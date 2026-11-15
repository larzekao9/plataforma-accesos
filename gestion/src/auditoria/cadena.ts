import { createHash } from "node:crypto";
import { asc, desc, sql } from "drizzle-orm";
import type { Db, Ejecutor } from "../datos/conexion.ts";
import { auditoria } from "../datos/esquema.ts";

/**
 * Auditoría de solo agregar con cadena de hashes: cada fila incluye el hash de la anterior, así que
 * alterar, borrar o reordenar una fila rompe la cadena y `verificarCadena` lo detecta.
 * (La base además impide UPDATE/DELETE con un trigger y con permisos del rol.)
 */
export const GENESIS = "0".repeat(64);

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

export interface EntradaAuditoria {
  readonly actorId: string;
  readonly actorRol: string;
  readonly accion: string;
  readonly objetoTipo: string;
  readonly objetoId: string;
  readonly antes?: Json;
  readonly despues?: Json;
}

/** JSON canónico (claves ordenadas): jsonb de Postgres no conserva el orden, el hash no puede depender de él. */
export function canonico(v: Json | undefined): string {
  if (v === undefined || v === null) return "null";
  if (Array.isArray(v)) return `[${v.map(canonico).join(",")}]`;
  if (typeof v === "object") {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonico(v[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

export function calcularHash(prev: string, e: EntradaAuditoria, en: Date): string {
  const cuerpo = [prev, e.actorId, e.actorRol, e.accion, e.objetoTipo, e.objetoId, canonico(e.antes), canonico(e.despues), en.toISOString()].join("\n");
  return createHash("sha256").update(cuerpo).digest("hex");
}

/** La auditoría guarda QUÉ cambió, nunca secretos: se rechaza cualquier campo con nombre de secreto. */
const CLAVES_PROHIBIDAS = /^(token|pin|clave|contrasena|contraseña|secreto|password|hash_clave|hashclave|hash_token|hash_pin)$/i;
export function sinSecretos(v: Json | undefined, ruta = ""): void {
  if (v === undefined || v === null || typeof v !== "object") return;
  if (Array.isArray(v)) return v.forEach((x, i) => sinSecretos(x, `${ruta}[${i}]`));
  for (const [k, x] of Object.entries(v)) {
    if (CLAVES_PROHIBIDAS.test(k)) throw new Error(`auditoría: el campo "${ruta}${k}" parece un secreto y no se registra`);
    sinSecretos(x, `${ruta}${k}.`);
  }
}

/** Debe llamarse DENTRO de la transacción del cambio: si el cambio se deshace, el registro también. */
export async function registrar(tx: Ejecutor, e: EntradaAuditoria, ahora: Date): Promise<void> {
  sinSecretos(e.antes);
  sinSecretos(e.despues);
  // Serializa las altas para que la cadena tenga un único "último" (bloqueo liberado al cerrar la transacción).
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('gestion.auditoria'))`);
  const [ultima] = await tx.select({ hash: auditoria.hash }).from(auditoria).orderBy(desc(auditoria.id)).limit(1);
  const prev = ultima?.hash ?? GENESIS;
  await tx.insert(auditoria).values({
    actorId: e.actorId, actorRol: e.actorRol, accion: e.accion, objetoTipo: e.objetoTipo, objetoId: e.objetoId,
    antes: e.antes ?? null, despues: e.despues ?? null, hashPrev: prev, hash: calcularHash(prev, e, ahora), en: ahora,
  });
}

export type ResultadoCadena = { ok: true; filas: number } | { ok: false; filas: number; enId: number; motivo: "hash_prev" | "hash" };

/** Recorre toda la cadena y recalcula cada hash. */
export async function verificarCadena(db: Db): Promise<ResultadoCadena> {
  const filas = await db.select().from(auditoria).orderBy(asc(auditoria.id));
  let prev = GENESIS;
  for (const f of filas) {
    if (f.hashPrev !== prev) return { ok: false, filas: filas.length, enId: f.id, motivo: "hash_prev" };
    const esperado = calcularHash(prev, {
      actorId: f.actorId, actorRol: f.actorRol, accion: f.accion, objetoTipo: f.objetoTipo, objetoId: f.objetoId,
      antes: (f.antes ?? undefined) as Json | undefined, despues: (f.despues ?? undefined) as Json | undefined,
    }, f.en);
    if (f.hash !== esperado) return { ok: false, filas: filas.length, enId: f.id, motivo: "hash" };
    prev = f.hash;
  }
  return { ok: true, filas: filas.length };
}
