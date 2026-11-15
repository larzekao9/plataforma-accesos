// Dominio puro del validador: ¿esta credencial puede recibir un token ahora? La hora entra por parámetro.
export type EstadoCredencial = "ACTIVA" | "SUSPENDIDA" | "REVOCADA";

export interface CredencialVista {
  readonly estado: EstadoCredencial;
  /** null = de por vida. */
  readonly vence: Date | null;
  readonly bloqueadoHasta: Date | null;
}

export type MotivoRechazo = "suspendido" | "revocado" | "vencido" | "bloqueado";

/** Orden de precedencia: lo definitivo (revocado) pesa más que lo transitorio (bloqueo del PIN). */
export function motivoDeRechazo(c: CredencialVista, ahora: Date): MotivoRechazo | null {
  if (c.estado === "REVOCADA") return "revocado";
  if (c.estado === "SUSPENDIDA") return "suspendido";
  if (c.vence !== null && ahora.getTime() >= c.vence.getTime()) return "vencido";
  if (c.bloqueadoHasta !== null && ahora.getTime() < c.bloqueadoHasta.getTime()) return "bloqueado";
  return null;
}

export const puedeEmitirToken = (c: CredencialVista, ahora: Date): boolean => motivoDeRechazo(c, ahora) === null;
