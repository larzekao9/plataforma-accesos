import { desc, eq, ne, sql } from "drizzle-orm";
import { administradores, asignaciones, auditoria, concesiones, productos, vendedores } from "../datos/esquema.ts";
import { USUARIO_DIRECTO } from "../datos/directo.ts";
import { puede, type Actor } from "../dominio/index.ts";
import { descifrar } from "../seguridad/datos-personales.ts";
import { errorApp } from "@plataforma/contratos";
import { verificarCadena } from "../auditoria/cadena.ts";
import type { Deps } from "./comun.ts";

/** Lecturas para el panel. El vendedor solo ve lo asignado a él; nunca se devuelven hashes ni datos cifrados. */

export async function listarProductos(d: Deps, _actor: Actor) {
  return d.db.select({ id: productos.id, slug: productos.slug, nombre: productos.nombre, tipo: productos.tipo,
    vigenciaTipo: productos.vigenciaTipo, vigenciaDias: productos.vigenciaDias, ttl: productos.ttlTokenSegundos, estado: productos.estado, pinEn: productos.pinEn, urlEnlace: productos.urlEnlace }).from(productos);
}

export async function listarVendedores(d: Deps, actor: Actor) {
  if (!puede(actor, "crear_vendedor")) throw errorApp("sin_permiso");
  return d.db.select({ id: vendedores.id, usuario: vendedores.usuario, nombre: vendedores.nombre, estado: vendedores.estado }).from(vendedores).where(ne(vendedores.usuario, USUARIO_DIRECTO));
}

export async function listarAsignaciones(d: Deps, actor: Actor) {
  const q = d.db.select({
    id: asignaciones.id, productoId: asignaciones.productoId, productoSlug: productos.slug, productoNombre: productos.nombre,
    vendedorId: asignaciones.vendedorId, vendedor: vendedores.nombre, cupoTotal: asignaciones.cupoTotal, cupoUsado: asignaciones.cupoUsado,
    vence: asignaciones.vence, estado: asignaciones.estado,
  }).from(asignaciones)
    .innerJoin(productos, eq(productos.id, asignaciones.productoId))
    .innerJoin(vendedores, eq(vendedores.id, asignaciones.vendedorId));
  return actor.rol === "administrador" ? q.where(ne(vendedores.usuario, USUARIO_DIRECTO)) : q.where(eq(asignaciones.vendedorId, actor.id));
}

export async function listarConcesiones(d: Deps, actor: Actor) {
  const q = d.db.select({
    id: concesiones.id, productoSlug: productos.slug, estado: concesiones.estado, vence: concesiones.vence, emitidaPor: concesiones.emitidaPor,
    creadoEn: concesiones.creadoEn, vendedorId: asignaciones.vendedorId, titularCifrado: concesiones.titularCifrado,
  }).from(concesiones)
    .innerJoin(asignaciones, eq(asignaciones.id, concesiones.asignacionId))
    .innerJoin(productos, eq(productos.id, concesiones.productoId))
    .orderBy(desc(concesiones.creadoEn)).limit(200);
  const filas = actor.rol === "administrador" ? await q : await q.where(eq(asignaciones.vendedorId, actor.id));
  return filas.map(({ titularCifrado, ...f }) => {
    let titular: string | null = null;
    if (titularCifrado) {
      try { titular = (JSON.parse(descifrar(d.config.claveDatos, titularCifrado)) as { nombre?: string }).nombre ?? null; } catch { titular = null; }
    }
    return { ...f, titular, puedeSuspender: puede(actor, "suspender_concesion", { concesionEmitidaPor: f.emitidaPor }) };
  });
}

export async function listarAuditoria(d: Deps, actor: Actor) {
  if (!puede(actor, "ver_auditoria")) throw errorApp("sin_permiso");
  const filas = await d.db.select({ id: auditoria.id, actorId: auditoria.actorId, actorRol: auditoria.actorRol, accion: auditoria.accion,
    objetoTipo: auditoria.objetoTipo, objetoId: auditoria.objetoId, en: auditoria.en }).from(auditoria).orderBy(desc(auditoria.id)).limit(200);
  return { filas, cadena: await verificarCadena(d.db) };
}

/** Nombre para mostrar de quien tiene la sesión. */
export async function nombreDe(d: Deps, actor: Actor): Promise<string> {
  const tabla = actor.rol === "administrador" ? administradores : vendedores;
  const [c] = await d.db.select({ nombre: tabla.nombre }).from(tabla).where(eq(tabla.id, actor.id));
  return c?.nombre ?? "";
}

/** Indicadores para alertar (ver docs/RUNBOOK.md): atraso del outbox, concesiones atascadas en ACTIVANDO e integridad de la auditoría. */
export async function indicadoresDeGestion(d: Deps) {
  const ahora = d.reloj();
  const r = await d.db.execute(sql`SELECT
      (SELECT count(*)::int FROM gestion.outbox WHERE entregado_en IS NULL) AS pendientes,
      (SELECT count(*)::int FROM gestion.outbox WHERE entregado_en IS NULL AND intentos >= 12) AS atrasados,
      COALESCE((SELECT extract(epoch FROM (${ahora.toISOString()}::timestamptz - min(creado_en)))::int FROM gestion.outbox WHERE entregado_en IS NULL), 0) AS edad,
      (SELECT count(*)::int FROM gestion.concesiones WHERE estado = 'ACTIVANDO' AND creado_en < ${new Date(ahora.getTime() - 300_000).toISOString()}::timestamptz) AS activando`);
  const f = ((Array.isArray(r) ? r : (r as { rows: unknown[] }).rows) as Array<Record<string, number>>)[0]!;
  return { pendientes: Number(f.pendientes), atrasados: Number(f.atrasados), edadMaximaSegundos: Number(f.edad), activandoAntiguas: Number(f.activando), auditoriaIntegra: (await verificarCadena(d.db)).ok };
}
