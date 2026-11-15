import { fallo, ok, type Resultado } from "./resultado.ts";

// Máquina de estados de una concesión (el acceso de UN cliente a UN producto).
export const ESTADOS_CONCESION = ["ACTIVANDO", "ACTIVA", "SUSPENDIDA", "VENCIDA", "REVOCADA"] as const;
export type EstadoConcesion = (typeof ESTADOS_CONCESION)[number];

export type EventoConcesion =
  | "CONFIRMAR_ACTIVACION" // el validador confirmó que ya existe la credencial
  | "SUSPENDER"
  | "REACTIVAR"
  | "VENCER"
  | "RENOVAR"
  | "REVOCAR";

const TABLA: Record<EstadoConcesion, Partial<Record<EventoConcesion, EstadoConcesion>>> = {
  ACTIVANDO: { CONFIRMAR_ACTIVACION: "ACTIVA", REVOCAR: "REVOCADA" },
  ACTIVA: { SUSPENDER: "SUSPENDIDA", VENCER: "VENCIDA", REVOCAR: "REVOCADA" },
  SUSPENDIDA: { REACTIVAR: "ACTIVA", REVOCAR: "REVOCADA" },
  VENCIDA: { RENOVAR: "ACTIVA", REVOCAR: "REVOCADA" },
  REVOCADA: {}, // terminal
};

export function transicionar(
  estado: EstadoConcesion,
  evento: EventoConcesion,
): Resultado<EstadoConcesion, "TRANSICION_INVALIDA"> {
  const destino = TABLA[estado][evento];
  return destino ? ok(destino) : fallo("TRANSICION_INVALIDA");
}

/** Solo una concesión ACTIVA permite entrar al producto. */
export const permiteAcceso = (estado: EstadoConcesion): boolean => estado === "ACTIVA";
