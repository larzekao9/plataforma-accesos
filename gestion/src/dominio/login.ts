// Bloqueo progresivo del login del personal. Puro: la hora y los contadores entran por parámetro.
export const FALLOS_SIN_BLOQUEO = 5;
export const BLOQUEO_MAXIMO_MINUTOS = 60;

/** 0 mientras no se llegue al umbral; luego 1, 2, 4, 8… minutos con tope de 60. */
export function minutosDeBloqueo(fallosSeguidos: number): number {
  if (!Number.isInteger(fallosSeguidos) || fallosSeguidos < FALLOS_SIN_BLOQUEO) return 0;
  return Math.min(2 ** (fallosSeguidos - FALLOS_SIN_BLOQUEO), BLOQUEO_MAXIMO_MINUTOS);
}

export const bloqueadoHasta = (fallosSeguidos: number, ahora: Date): Date | null => {
  const m = minutosDeBloqueo(fallosSeguidos);
  return m === 0 ? null : new Date(ahora.getTime() + m * 60_000);
};

export const estaBloqueado = (hasta: Date | null, ahora: Date): boolean => hasta !== null && ahora.getTime() < hasta.getTime();
