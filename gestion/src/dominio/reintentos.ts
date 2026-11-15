// Reintentos del outbox: backoff exponencial con "jitter completo". El azar entra por parámetro (0 ≤ azar < 1).
export const ESPERA_BASE_SEGUNDOS = 5;
export const ESPERA_MAXIMA_SEGUNDOS = 3600;
/** Pasado este número de fallos seguidos, el evento se marca "atrasado" (alerta). Nunca se descarta: el orden por concesión importa. */
export const INTENTOS_ATRASADO = 12;

/** Espera tras el intento número `intentos` (1 = primer fallo): aleatoria en [0, min(tope, base·2^(n-1))). */
export function segundosDeEspera(intentos: number, azar: number): number {
  const techo = Math.min(ESPERA_MAXIMA_SEGUNDOS, ESPERA_BASE_SEGUNDOS * 2 ** Math.max(0, intentos - 1));
  return Math.max(1, Math.ceil(techo * Math.min(Math.max(azar, 0), 0.999999)));
}
