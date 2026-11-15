import { errorApp, EventoSchema } from "@plataforma/contratos";
import { eq, inArray } from "drizzle-orm";
import { registrar } from "../auditoria/cadena.ts";
import { administradores, asignaciones, concesiones, productos, vendedores } from "../datos/esquema.ts";
import { claveEvento, encolarEvento, type Deps } from "./comun.ts";
import { claveEmision } from "./concesiones.ts";

/**
 * FASE 6 · migración desde microcurso. Importa vendedores, administradores y accesos YA EMITIDOS sin que nadie tenga que
 * cambiar su enlace ni su PIN: los hashes se copian tal cual (microcurso usa SHA-256 para el token y
 * HMAC(CLAVE_SERVIDOR, id:pin) para el PIN, que es exactamente el esquema de la plataforma; basta con que
 * `PIN_HMAC_SECRETO` sea la `CLAVE_SERVIDOR` de microcurso). Los accesos viajan al validador por el outbox normal.
 * Idempotente: volver a ejecutarla no duplica nada. NO borra nada en el origen.
 */
export interface PersonalOrigen { id: string; email: string; nombre: string; rol: "vendedor" | "administrador"; hashClave: string; activo: boolean }
export interface AccesoOrigen { id: string; estado: string; hashToken: string | null; hashPin: string | null; creadoPor: string | null; creadoEn: Date }

export interface ReporteImportacion {
  administradores: number; vendedores: number; asignaciones: number;
  concesiones: number; revocadas: number; yaExistian: number;
  omitidos: Array<{ id: string; motivo: string }>;
}

const HEX64 = /^[0-9a-f]{64}$/;
const USUARIO_HUERFANOS = "migracion";

/**
 * Estado del acceso en la plataforma. La plataforma solo decide "¿puede entrar?": REVOCADO la cierra; todo lo demás
 * queda ACTIVA. Los plazos del curso (EXPIRADO, intentos, constancia) siguen siendo reglas de microcurso, que las aplica él mismo.
 */
export const estadoEnPlataforma = (estadoOrigen: string): "ACTIVA" | "REVOCADA" => (estadoOrigen === "REVOCADO" ? "REVOCADA" : "ACTIVA");

export async function importarDesdeMicrocurso(d: Deps, o: { personal: PersonalOrigen[]; accesos: AccesoOrigen[]; productoSlug: string }): Promise<ReporteImportacion> {
  const ahora = d.reloj();
  const rep: ReporteImportacion = { administradores: 0, vendedores: 0, asignaciones: 0, concesiones: 0, revocadas: 0, yaExistian: 0, omitidos: [] };

  return d.db.transaction(async (tx) => {
    const [prod] = await tx.select().from(productos).where(eq(productos.slug, o.productoSlug));
    if (!prod) throw errorApp("no_encontrado", `producto ${o.productoSlug}: regístralo primero en gestion`);

    // 1) Personal (mismo id: así `emitida_por` sigue apuntando a la misma persona). La contraseña scrypt se copia tal cual.
    const rolDe = new Map(o.personal.map((p) => [p.id, p.rol]));
    for (const p of o.personal) {
      const estado = p.activo ? "ACTIVO" : "SUSPENDIDO";
      const fila = { id: p.id, usuario: p.email, nombre: p.nombre, hashClave: p.hashClave, estado } as const;
      if (p.rol === "administrador") {
        const r = await tx.insert(administradores).values(fila).onConflictDoNothing().returning({ id: administradores.id });
        rep.administradores += r.length;
      } else {
        const r = await tx.insert(vendedores).values(fila).onConflictDoNothing().returning({ id: vendedores.id });
        rep.vendedores += r.length;
      }
    }

    // 2) Accesos que se pueden importar (con enlace y PIN válidos).
    const yaHay = new Set((await tx.select({ id: concesiones.id }).from(concesiones).where(inArray(concesiones.id, o.accesos.map((a) => a.id)))).map((c) => c.id));
    const validos: AccesoOrigen[] = [];
    for (const a of o.accesos) {
      if (yaHay.has(a.id)) { rep.yaExistian++; continue; }
      if (!a.hashToken || !a.hashPin) { rep.omitidos.push({ id: a.id, motivo: "sin_enlace_o_pin" }); continue; }
      if (!HEX64.test(a.hashToken) || !HEX64.test(a.hashPin)) { rep.omitidos.push({ id: a.id, motivo: "hash_con_formato_distinto" }); continue; }
      validos.push(a);
    }

    // 3) Una asignación por vendedor (cupo = lo ya emitido: el administrador lo amplía a mano). Los accesos creados por un
    //    administrador o sin autor cuelgan de un vendedor técnico "migracion" (suspendido: no inicia sesión ni emite).
    const emisor = (a: AccesoOrigen) => (a.creadoPor && rolDe.get(a.creadoPor) === "vendedor" ? a.creadoPor : null);
    const porVendedor = new Map<string | null, AccesoOrigen[]>();
    for (const a of validos) porVendedor.set(emisor(a), [...(porVendedor.get(emisor(a)) ?? []), a]);

    for (const [vendedorId, lista] of porVendedor) {
      let vid = vendedorId;
      if (!vid) {
        const [t] = await tx.insert(vendedores).values({ usuario: USUARIO_HUERFANOS, nombre: "Migración (accesos sin vendedor)", hashClave: "no-inicia-sesion", estado: "SUSPENDIDO" })
          .onConflictDoNothing().returning({ id: vendedores.id });
        vid = t?.id ?? (await tx.select({ id: vendedores.id }).from(vendedores).where(eq(vendedores.usuario, USUARIO_HUERFANOS)))[0]!.id;
      }
      const [existente] = await tx.select().from(asignaciones).where(eq(asignaciones.vendedorId, vid));
      let asig = existente && existente.productoId === prod.id ? existente : undefined;
      if (!asig) {
        const [nueva] = await tx.insert(asignaciones).values({
          productoId: prod.id, vendedorId: vid, cupoTotal: lista.length, cupoUsado: lista.length,
          estado: vendedorId ? "ACTIVA" : "SUSPENDIDA", otorgadaPor: "migracion", motivo: "Importado desde microcurso",
        }).returning();
        asig = nueva!;
        rep.asignaciones++;
      } else {
        await tx.update(asignaciones).set({ cupoTotal: asig.cupoTotal + lista.length, cupoUsado: asig.cupoUsado + lista.length }).where(eq(asignaciones.id, asig.id));
      }

      for (const a of lista) {
        const estado = estadoEnPlataforma(a.estado);
        await tx.insert(concesiones).values({
          id: a.id, asignacionId: asig.id, productoId: prod.id, estado, vence: null, emitidaPor: vendedorId ?? a.creadoPor ?? USUARIO_HUERFANOS,
          creadoEn: a.creadoEn, actualizadoEn: ahora,
        });
        // El validador recibe las MISMAS credenciales por el camino normal (firmado, idempotente, en orden).
        await encolarEvento(tx, EventoSchema.parse({
          tipo: "credencial.emitida", idempotency_key: claveEmision(a.id), emitido_en: ahora.toISOString(),
          carga: { concesion_id: a.id, producto_slug: prod.slug, producto_origen: prod.origen, hash_token: a.hashToken, hash_pin: a.hashPin, vence: null, ttl_token_segundos: prod.ttlTokenSegundos },
        }), a.id);
        if (estado === "REVOCADA") {
          await encolarEvento(tx, EventoSchema.parse({
            tipo: "concesion.revocada", idempotency_key: claveEvento("concesion.revocada", a.id, ahora, "migracion"), emitido_en: ahora.toISOString(),
            carga: { concesion_id: a.id, actor_id: "migracion", motivo: "Revocado en microcurso antes de la migración" },
          }), a.id);
          rep.revocadas++;
        }
        await registrar(tx, { actorId: "migracion", actorRol: "sistema", accion: "concesion.importada", objetoTipo: "concesion", objetoId: a.id, despues: { origen: "microcurso", estado } }, ahora);
        rep.concesiones++;
      }
    }
    return rep;
  });
}
