import { fallo, ok, type Resultado } from "./resultado.ts";
import { estaVencida } from "./vigencia.ts";

// Asignación = permiso que el ADMINISTRADOR da a un VENDEDOR sobre un PRODUCTO, con cupo.
// Regla de negocio: suspender o retirar una asignación SOLO impide emitir nuevos accesos.
// Estas funciones no reciben ni modifican concesiones a propósito: las ya emitidas no se tocan.
export type EstadoAsignacion = "ACTIVA" | "SUSPENDIDA" | "RETIRADA";

export interface Asignacion {
  readonly id: string;
  readonly productoId: string;
  readonly vendedorId: string;
  readonly cupoTotal: number;
  readonly cupoUsado: number;
  readonly vence: Date | null;
  readonly estado: EstadoAsignacion;
}

export const cupoDisponible = (a: Asignacion): number => Math.max(0, a.cupoTotal - a.cupoUsado);

export type ErrorEmision = "ASIGNACION_NO_ACTIVA" | "ASIGNACION_VENCIDA" | "CUPO_AGOTADO";

/** Consume 1 de cupo. La BD repite esta regla de forma atómica (UPDATE ... WHERE cupo_usado < cupo_total). */
export function emitir(a: Asignacion, ahora: Date): Resultado<Asignacion, ErrorEmision> {
  if (a.estado !== "ACTIVA") return fallo("ASIGNACION_NO_ACTIVA");
  if (estaVencida(a.vence, ahora)) return fallo("ASIGNACION_VENCIDA");
  if (cupoDisponible(a) <= 0) return fallo("CUPO_AGOTADO");
  return ok({ ...a, cupoUsado: a.cupoUsado + 1 });
}

/** El administrador devuelve cupo a mano (p. ej. tras un reembolso). */
export function reponerCupo(a: Asignacion, cantidad: number): Resultado<Asignacion, "CANTIDAD_INVALIDA" | "EXCEDE_USADO"> {
  if (!Number.isInteger(cantidad) || cantidad <= 0) return fallo("CANTIDAD_INVALIDA");
  if (cantidad > a.cupoUsado) return fallo("EXCEDE_USADO");
  return ok({ ...a, cupoUsado: a.cupoUsado - cantidad });
}

export function ajustarCupoTotal(a: Asignacion, nuevoTotal: number): Resultado<Asignacion, "CUPO_INVALIDO" | "MENOR_QUE_USADO"> {
  if (!Number.isInteger(nuevoTotal) || nuevoTotal < 0) return fallo("CUPO_INVALIDO");
  if (nuevoTotal < a.cupoUsado) return fallo("MENOR_QUE_USADO");
  return ok({ ...a, cupoTotal: nuevoTotal });
}

export function suspender(a: Asignacion): Resultado<Asignacion, "TRANSICION_INVALIDA"> {
  return a.estado === "ACTIVA" ? ok({ ...a, estado: "SUSPENDIDA" }) : fallo("TRANSICION_INVALIDA");
}

export function reactivar(a: Asignacion): Resultado<Asignacion, "TRANSICION_INVALIDA"> {
  return a.estado === "SUSPENDIDA" ? ok({ ...a, estado: "ACTIVA" }) : fallo("TRANSICION_INVALIDA");
}

/** Retirada es terminal: para volver a dar el producto se crea una asignación nueva. */
export function retirar(a: Asignacion): Resultado<Asignacion, "TRANSICION_INVALIDA"> {
  return a.estado === "RETIRADA" ? fallo("TRANSICION_INVALIDA") : ok({ ...a, estado: "RETIRADA" });
}
