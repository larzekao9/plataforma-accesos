// Bloqueo progresivo del PIN. Puro: la hora y el contador entran por parámetro.
// Un PIN de 6 dígitos tiene 10^6 valores: con 3 intentos libres y esperas de 1, 2, 4… hasta 60 minutos,
// probar todo el espacio de UNA credencial llevaría más de un siglo.
export const FALLOS_SIN_BLOQUEO = 3;
export const BLOQUEO_MAXIMO_MINUTOS = 60;

export function minutosDeBloqueo(fallosSeguidos: number): number {
  if (!Number.isInteger(fallosSeguidos) || fallosSeguidos < FALLOS_SIN_BLOQUEO) return 0;
  return Math.min(2 ** (fallosSeguidos - FALLOS_SIN_BLOQUEO), BLOQUEO_MAXIMO_MINUTOS);
}

export interface EstadoPin { readonly fallosSeguidos: number; readonly bloqueadoHasta: Date | null }

/** Resultado de un PIN equivocado. */
export function registrarFallo(e: EstadoPin, ahora: Date): EstadoPin {
  const fallosSeguidos = e.fallosSeguidos + 1;
  const m = minutosDeBloqueo(fallosSeguidos);
  return { fallosSeguidos, bloqueadoHasta: m === 0 ? e.bloqueadoHasta : new Date(ahora.getTime() + m * 60_000) };
}

export const pinAcertado = (): EstadoPin => ({ fallosSeguidos: 0, bloqueadoHasta: null });
export const minutosRestantes = (hasta: Date, ahora: Date): number => Math.max(1, Math.ceil((hasta.getTime() - ahora.getTime()) / 60_000));
