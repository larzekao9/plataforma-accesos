import { errorApp, hashPin, hashToken, ConfirmacionActivacionSchema, EmitirConcesionSchema, type Evento } from "@plataforma/contratos";
import { and, eq } from "drizzle-orm";
import type { z } from "zod";
import { registrar } from "../auditoria/cadena.ts";
import { reservarCupoDirecto } from "../datos/directo.ts";
import { consumirCupo, type FilaAsignacion } from "../datos/emision.ts";
import { asignaciones, concesiones, productos } from "../datos/esquema.ts";
import {
  calcularVencimiento, emitir, transicionar, type Actor, type EstadoConcesion, type EventoConcesion,
} from "../dominio/index.ts";
import { cifrar, indiceCiego } from "../seguridad/datos-personales.ts";
import { aAsignacion } from "./asignaciones.ts";
import { ACTOR_SISTEMA, claveEvento, encolarEvento, errorDeDominio, esViolacionUnica, exigir, type Deps } from "./comun.ts";

export interface EmisionRealizada {
  readonly concesionId: string;
  readonly estado: "ACTIVANDO";
  /** Se muestra UNA sola vez: en gestion solo queda el hash. */
  readonly enlace: string;
  readonly pin: string;
  readonly vence: Date | null;
}

/** Clave fija del evento de emisión: la confirmación del validador la cita para demostrar que es la suya. */
export const claveEmision = (concesionId: string) => `credencial.emitida:${concesionId}`;

/**
 * EMITIR = UNA transacción (docs/PLAN_ARQUITECTURA.md §3): valida asignación y permisos, consume cupo de forma
 * atómica, crea la concesión en ACTIVANDO, genera token (256 bits) y PIN, escribe en el outbox solo los HASHES
 * y registra la auditoría. Si algo falla, no queda nada (ni cupo consumido).
 */
export async function emitirConcesion(d: Deps, actor: Actor, entrada: z.input<typeof EmitirConcesionSchema>): Promise<EmisionRealizada> {
  const e = EmitirConcesionSchema.parse(entrada);
  const ahora = d.reloj();
  try {
    return await d.db.transaction(async (tx) => {
      if (e.producto_id) exigir(actor, "emitir_directo");
      const asignacionId = e.asignacion_id ?? await reservarCupoDirecto(tx, e.producto_id!, actor.id);
      const [a] = await tx.select().from(asignaciones).where(eq(asignaciones.id, asignacionId));
      if (!a) throw errorApp("no_encontrado");
      exigir(actor, "emitir_concesion", { asignacionVendedorId: a.vendedorId });

      const [p] = await tx.select().from(productos).where(eq(productos.id, a.productoId));
      if (!p) throw errorApp("no_encontrado");
      if (p.estado !== "ACTIVO") throw errorApp("conflicto", "PRODUCTO_NO_ACTIVO");

      if (e.clave_idempotencia) {
        const [previa] = await tx.select({ id: concesiones.id }).from(concesiones)
          .where(and(eq(concesiones.emitidaPor, actor.id), eq(concesiones.claveIdempotencia, e.clave_idempotencia)));
        if (previa) throw errorApp("ya_emitida", previa.id);
      }

      // Cupo: una sola sentencia atómica. Si no devuelve fila, se pregunta al dominio por qué.
      const consumida = await consumirCupo(tx, a.id, ahora);
      if (!consumida) {
        const r = emitir(aAsignacion((await tx.select().from(asignaciones).where(eq(asignaciones.id, a.id)))[0] as FilaAsignacion), ahora);
        throw errorDeDominio(r.ok ? "CUPO_AGOTADO" : r.error);
      }

      const vence = calcularVencimiento(
        p.vigenciaTipo === "dias" ? { tipo: "dias", dias: p.vigenciaDias ?? 0 } : { tipo: "vitalicia" }, ahora);
      if (!vence.ok) throw errorApp("entrada", vence.error);

      const concesionId = d.gen.uuid();
      const token = d.gen.token();
      const pin = d.gen.pin();
      const nombre = e.titular?.nombre, contacto = e.titular?.contacto;
      await tx.insert(concesiones).values({
        id: concesionId, asignacionId: a.id, productoId: p.id, estado: "ACTIVANDO", vence: vence.valor, emitidaPor: actor.id,
        claveIdempotencia: e.clave_idempotencia ?? null, creadoEn: ahora, actualizadoEn: ahora, // la hora la dicta el reloj inyectado, no `now()` de la base
        titularCifrado: e.titular ? cifrar(d.config.claveDatos, JSON.stringify({ nombre, contacto })) : null,
        titularIndice: contacto ? indiceCiego(d.config.claveIndice, contacto) : null,
      });

      // Al outbox viajan SOLO los hashes (nunca el token ni el PIN).
      await encolarEvento(tx, {
        tipo: "credencial.emitida", idempotency_key: claveEmision(concesionId), emitido_en: ahora.toISOString(),
        carga: {
          concesion_id: concesionId, producto_slug: p.slug, producto_origen: p.origen,
          hash_token: hashToken(token), hash_pin: hashPin(d.config.pinSecreto, concesionId, pin),
          vence: vence.valor ? vence.valor.toISOString() : null, ttl_token_segundos: p.ttlTokenSegundos,
        },
      }, concesionId);

      await registrar(tx, {
        actorId: actor.id, actorRol: actor.rol, accion: "concesion.emitida", objetoTipo: "concesion", objetoId: concesionId,
        despues: { producto_id: p.id, asignacion_id: a.id, estado: "ACTIVANDO", vence: vence.valor ? vence.valor.toISOString() : null },
      }, ahora);

      return { concesionId, estado: "ACTIVANDO" as const, enlace: p.pinEn === "producto" && p.urlEnlace ? `${p.urlEnlace}/${token}` : `${d.config.validadorUrlPublica ?? d.config.validadorUrl}/a/${token}`, pin, vence: vence.valor };
    });
  } catch (err) {
    if (esViolacionUnica(err)) throw errorApp("ya_emitida");
    throw err;
  }
}

type AccionEstado = { evento: EventoConcesion; tipo: "concesion.suspendida" | "concesion.reactivada" | "concesion.revocada"; accion: "suspender_concesion" | "reactivar_concesion" | "revocar_concesion"; nombre: string };
const ACCIONES: Record<"suspender" | "reactivar" | "revocar", AccionEstado> = {
  suspender: { evento: "SUSPENDER", tipo: "concesion.suspendida", accion: "suspender_concesion", nombre: "concesion.suspendida" },
  reactivar: { evento: "REACTIVAR", tipo: "concesion.reactivada", accion: "reactivar_concesion", nombre: "concesion.reactivada" },
  revocar: { evento: "REVOCAR", tipo: "concesion.revocada", accion: "revocar_concesion", nombre: "concesion.revocada" },
};

/**
 * Suspender / reactivar / revocar una concesión. El administrador puede con cualquiera; el vendedor solo suspende
 * las que ÉL emitió (`puede()`). Cambio de estado con comparación (WHERE estado = el leído): dos acciones
 * simultáneas no se pisan. El validador se entera por el outbox.
 */
export async function cambiarEstadoConcesion(d: Deps, actor: Actor, id: string, cual: keyof typeof ACCIONES, motivo?: string) {
  const a = ACCIONES[cual];
  const ahora = d.reloj();
  return d.db.transaction(async (tx) => {
    const [c] = await tx.select().from(concesiones).where(eq(concesiones.id, id)).for("update");
    if (!c) throw errorApp("no_encontrado");
    exigir(actor, a.accion, { concesionEmitidaPor: c.emitidaPor });
    const t = transicionar(c.estado, a.evento);
    if (!t.ok) throw errorDeDominio(t.error);
    const filas = await tx.update(concesiones).set({ estado: t.valor, actualizadoEn: ahora })
      .where(and(eq(concesiones.id, id), eq(concesiones.estado, c.estado))).returning({ id: concesiones.id });
    if (filas.length === 0) throw errorApp("conflicto", "CAMBIO_SIMULTANEO");
    const evento: Evento = {
      tipo: a.tipo, idempotency_key: claveEvento(a.tipo, id, ahora, d.gen.sufijo()), emitido_en: ahora.toISOString(),
      carga: { concesion_id: id, actor_id: actor.id, motivo: motivo ?? null },
    };
    await encolarEvento(tx, evento, id);
    await registrar(tx, {
      actorId: actor.id, actorRol: actor.rol, accion: a.nombre, objetoTipo: "concesion", objetoId: id,
      antes: { estado: c.estado }, despues: { estado: t.valor, ...(motivo ? { motivo } : {}) },
    }, ahora);
    return { id, estado: t.valor as EstadoConcesion };
  });
}

/** Genera un PIN nuevo. El PIN en claro se muestra una sola vez; solo su hash viaja y se guarda. */
export async function regenerarPin(d: Deps, actor: Actor, id: string): Promise<{ concesionId: string; pin: string }> {
  const ahora = d.reloj();
  return d.db.transaction(async (tx) => {
    const [c] = await tx.select().from(concesiones).where(eq(concesiones.id, id)).for("update");
    if (!c) throw errorApp("no_encontrado");
    exigir(actor, "regenerar_pin", { concesionEmitidaPor: c.emitidaPor });
    if (c.estado === "REVOCADA" || c.estado === "VENCIDA") throw errorDeDominio("TRANSICION_INVALIDA");
    const pin = d.gen.pin();
    await encolarEvento(tx, {
      tipo: "credencial.pin_regenerado", idempotency_key: claveEvento("credencial.pin_regenerado", id, ahora, d.gen.sufijo()),
      emitido_en: ahora.toISOString(),
      carga: { concesion_id: id, hash_pin: hashPin(d.config.pinSecreto, id, pin), actor_id: actor.id },
    }, id);
    await registrar(tx, {
      actorId: actor.id, actorRol: actor.rol, accion: "concesion.pin_regenerado", objetoTipo: "concesion", objetoId: id,
    }, ahora);
    return { concesionId: id, pin };
  });
}

/**
 * Confirmación del validador (ACTIVANDO → ACTIVA). Idempotente: repetirla sobre una concesión ya ACTIVA no hace nada.
 * La clave citada debe ser la del evento de emisión de ESA concesión.
 */
export async function confirmarActivacion(d: Deps, entrada: z.input<typeof ConfirmacionActivacionSchema>) {
  const e = ConfirmacionActivacionSchema.parse(entrada);
  if (e.evento_idempotency_key !== claveEmision(e.concesion_id)) throw errorApp("entrada", "evento_no_corresponde");
  const ahora = d.reloj();
  return d.db.transaction(async (tx) => {
    const [c] = await tx.select().from(concesiones).where(eq(concesiones.id, e.concesion_id)).for("update");
    if (!c) throw errorApp("no_encontrado");
    if (c.estado !== "ACTIVANDO") return { id: c.id, estado: c.estado as EstadoConcesion, cambio: false };
    const t = transicionar(c.estado, "CONFIRMAR_ACTIVACION");
    if (!t.ok) throw errorDeDominio(t.error);
    await tx.update(concesiones).set({ estado: t.valor, actualizadoEn: ahora }).where(eq(concesiones.id, c.id));
    await registrar(tx, {
      actorId: ACTOR_SISTEMA.id, actorRol: ACTOR_SISTEMA.rol, accion: "concesion.activada", objetoTipo: "concesion", objetoId: c.id,
      antes: { estado: c.estado }, despues: { estado: t.valor },
    }, ahora);
    return { id: c.id, estado: t.valor as EstadoConcesion, cambio: true };
  });
}
