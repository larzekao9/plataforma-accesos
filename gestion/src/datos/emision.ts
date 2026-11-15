import { and, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import { emitir, type Asignacion, type ErrorEmision } from "../dominio/index.ts";
import { fallo, ok, type Resultado } from "../dominio/resultado.ts";
import type { Db, Ejecutor } from "./conexion.ts";
import { asignaciones, concesiones } from "./esquema.ts";

export type FilaAsignacion = typeof asignaciones.$inferSelect;
export type FilaConcesion = typeof concesiones.$inferSelect;

const aDominio = (f: FilaAsignacion): Asignacion => ({
  id: f.id, productoId: f.productoId, vendedorId: f.vendedorId,
  cupoTotal: f.cupoTotal, cupoUsado: f.cupoUsado, vence: f.vence, estado: f.estado,
});

/**
 * Consume 1 de cupo de forma ATÓMICA: una sola sentencia que comprueba y suma a la vez.
 * Dos emisiones simultáneas nunca pasan el cupo: la segunda ve 0 filas. 0 filas = no se puede emitir.
 * La hora entra por parámetro (misma regla que `dominio.emitir`).
 */
export async function consumirCupo(tx: Ejecutor, asignacionId: string, ahora: Date): Promise<FilaAsignacion | null> {
  const filas = await tx
    .update(asignaciones)
    .set({ cupoUsado: sql`${asignaciones.cupoUsado} + 1` })
    .where(and(
      eq(asignaciones.id, asignacionId),
      eq(asignaciones.estado, "ACTIVA"),
      or(isNull(asignaciones.vence), gt(asignaciones.vence, ahora)),
      lt(asignaciones.cupoUsado, asignaciones.cupoTotal),
    ))
    .returning();
  return filas[0] ?? null;
}

export interface DatosConcesion {
  readonly asignacionId: string;
  readonly productoId: string;
  readonly emitidaPor: string;
  readonly vence: Date | null;
  readonly titularCifrado?: string | null;
  readonly titularIndice?: string | null;
}

export async function insertarConcesionActivando(tx: Ejecutor, d: DatosConcesion): Promise<FilaConcesion> {
  const [fila] = await tx
    .insert(concesiones)
    .values({
      asignacionId: d.asignacionId, productoId: d.productoId, emitidaPor: d.emitidaPor, vence: d.vence,
      titularCifrado: d.titularCifrado ?? null, titularIndice: d.titularIndice ?? null, estado: "ACTIVANDO",
    })
    .returning();
  return fila!;
}

/**
 * Por qué no se pudo emitir: se vuelve a leer la asignación y se pregunta al DOMINIO (una sola fuente de reglas).
 * Si el dominio dice que sí cabe, otro proceso la modificó entre medias: se informa como cupo agotado.
 */
async function motivoDeRechazo(tx: Ejecutor, asignacionId: string, ahora: Date): Promise<ErrorEmision | "NO_EXISTE"> {
  const [f] = await tx.select().from(asignaciones).where(eq(asignaciones.id, asignacionId));
  if (!f) return "NO_EXISTE";
  const r = emitir(aDominio(f), ahora);
  return r.ok ? "CUPO_AGOTADO" : r.error;
}

/**
 * Núcleo de la emisión dentro de UNA transacción: consume cupo y crea la concesión en ACTIVANDO.
 * (La fase 2 le suma permisos, token/PIN, outbox y auditoría en la misma transacción.)
 */
export async function reservarEmision(
  db: Db,
  d: Omit<DatosConcesion, "productoId">,
  ahora: Date,
): Promise<Resultado<FilaConcesion, ErrorEmision | "NO_EXISTE">> {
  return db.transaction(async (tx) => {
    const a = await consumirCupo(tx, d.asignacionId, ahora);
    if (!a) return fallo(await motivoDeRechazo(tx, d.asignacionId, ahora));
    return ok(await insertarConcesionActivando(tx, { ...d, productoId: a.productoId }));
  });
}
