import { errorApp, AsignarProductoSchema } from "@plataforma/contratos";
import { eq } from "drizzle-orm";
import type { z } from "zod";
import { registrar } from "../auditoria/cadena.ts";
import type { FilaAsignacion } from "../datos/emision.ts";
import { asignaciones, productos, vendedores } from "../datos/esquema.ts";
import {
  ajustarCupoTotal, reactivar, reponerCupo, retirar, suspender, type Accion, type Actor, type Asignacion, type Resultado,
} from "../dominio/index.ts";
import { errorDeDominio, esViolacionUnica, exigir, type Deps } from "./comun.ts";

export const aAsignacion = (f: FilaAsignacion): Asignacion => ({
  id: f.id, productoId: f.productoId, vendedorId: f.vendedorId, cupoTotal: f.cupoTotal, cupoUsado: f.cupoUsado, vence: f.vence, estado: f.estado,
});
const instantanea = (f: FilaAsignacion | Asignacion) => ({
  cupo_total: f.cupoTotal, cupo_usado: f.cupoUsado, estado: f.estado, vence: f.vence ? f.vence.toISOString() : null,
});

export async function asignarProducto(d: Deps, actor: Actor, entrada: z.input<typeof AsignarProductoSchema>) {
  exigir(actor, "asignar_producto");
  const e = AsignarProductoSchema.parse(entrada);
  const ahora = d.reloj();
  try {
    return await d.db.transaction(async (tx) => {
      const [p] = await tx.select().from(productos).where(eq(productos.id, e.producto_id));
      if (!p) throw errorApp("no_encontrado", "producto");
      if (p.estado !== "ACTIVO") throw errorApp("conflicto", "PRODUCTO_NO_ACTIVO");
      const [v] = await tx.select().from(vendedores).where(eq(vendedores.id, e.vendedor_id));
      if (!v) throw errorApp("no_encontrado", "vendedor");
      if (v.estado !== "ACTIVO") throw errorApp("conflicto", "VENDEDOR_NO_ACTIVO");
      const [a] = await tx.insert(asignaciones).values({
        productoId: p.id, vendedorId: v.id, cupoTotal: e.cupo_total, vence: e.vence ? new Date(e.vence) : null,
        otorgadaPor: actor.id, motivo: e.motivo ?? null,
      }).returning();
      await registrar(tx, {
        actorId: actor.id, actorRol: actor.rol, accion: "asignacion.otorgada", objetoTipo: "asignacion", objetoId: a!.id,
        despues: { producto_id: p.id, vendedor_id: v.id, ...instantanea(a!) },
      }, ahora);
      return a!;
    });
  } catch (err) {
    if (esViolacionUnica(err)) throw errorApp("conflicto", "ASIGNACION_YA_EXISTE");
    throw err;
  }
}

/**
 * Patrón de las acciones del administrador sobre una asignación: bloquea la fila (FOR UPDATE, así no corre
 * en paralelo con una emisión), aplica la regla PURA del dominio, guarda y audita. NUNCA toca las concesiones:
 * quitar o suspender una asignación solo impide emitir nuevos accesos.
 */
async function cambiarAsignacion(
  d: Deps, actor: Actor, accion: Accion, id: string, nombre: string,
  regla: (a: Asignacion) => Resultado<Asignacion, string>, motivo?: string,
): Promise<FilaAsignacion> {
  exigir(actor, accion);
  const ahora = d.reloj();
  return d.db.transaction(async (tx) => {
    const [actual] = await tx.select().from(asignaciones).where(eq(asignaciones.id, id)).for("update");
    if (!actual) throw errorApp("no_encontrado");
    const r = regla(aAsignacion(actual));
    if (!r.ok) throw errorDeDominio(r.error);
    const n = r.valor;
    const [nueva] = await tx.update(asignaciones)
      .set({ cupoTotal: n.cupoTotal, cupoUsado: n.cupoUsado, estado: n.estado })
      .where(eq(asignaciones.id, id)).returning();
    await registrar(tx, {
      actorId: actor.id, actorRol: actor.rol, accion: nombre, objetoTipo: "asignacion", objetoId: id,
      antes: instantanea(actual), despues: { ...instantanea(nueva!), ...(motivo ? { motivo } : {}) },
    }, ahora);
    return nueva!;
  });
}

export const ajustarCupo = (d: Deps, actor: Actor, id: string, nuevoTotal: number) =>
  cambiarAsignacion(d, actor, "ajustar_cupo", id, "asignacion.cupo_ajustado", (a) => ajustarCupoTotal(a, nuevoTotal));

/** Reposición MANUAL: si una concesión se revoca, el cupo no vuelve solo; el administrador lo devuelve aquí. */
export const reponerCupoAsignacion = (d: Deps, actor: Actor, id: string, cantidad: number, motivo: string) =>
  cambiarAsignacion(d, actor, "reponer_cupo", id, "asignacion.cupo_repuesto", (a) => reponerCupo(a, cantidad), motivo);

export const suspenderAsignacion = (d: Deps, actor: Actor, id: string) =>
  cambiarAsignacion(d, actor, "retirar_asignacion", id, "asignacion.suspendida", suspender);

export const reactivarAsignacion = (d: Deps, actor: Actor, id: string) =>
  cambiarAsignacion(d, actor, "retirar_asignacion", id, "asignacion.reactivada", reactivar);

export const retirarAsignacion = (d: Deps, actor: Actor, id: string) =>
  cambiarAsignacion(d, actor, "retirar_asignacion", id, "asignacion.retirada", retirar);
