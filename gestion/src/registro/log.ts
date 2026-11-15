/**
 * Logs estructurados (una línea JSON por evento) con id de petición. Los campos con nombre de secreto
 * (token, pin, clave, secreto, authorization, cookie, hash…) se ocultan SIEMPRE, anidados o no.
 */
export type Campos = Record<string, unknown>;
export interface Logger {
  info(msg: string, campos?: Campos): void;
  warn(msg: string, campos?: Campos): void;
  error(msg: string, campos?: Campos): void;
  hijo(campos: Campos): Logger;
}

const SECRETO = /(token|pin|clave|secreto|password|contrasena|authorization|cookie|hash|firma)/i;

/** Quita credenciales incrustadas en URLs (esquema://usuario:clave@host) de cualquier texto que vaya al log. */
export const limpiarTexto = (t: string): string => t.replace(/\/\/[^\s/@]+:[^\s/@]+@/g, "//[oculto]@");

export function ocultar(v: unknown, profundidad = 0): unknown {
  if (profundidad > 5) return "[profundo]";
  if (Array.isArray(v)) return v.map((x) => ocultar(x, profundidad + 1));
  if (v instanceof Error) return { nombre: v.name, mensaje: limpiarTexto(v.message) };
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRETO.test(k) ? "[oculto]" : ocultar(x, profundidad + 1)]));
  }
  return v;
}

export function crearLogger(base: Campos = {}, escribir: (linea: string) => void = (l) => { process.stdout.write(l + "\n"); }): Logger {
  const emitir = (nivel: string) => (msg: string, campos: Campos = {}) =>
    escribir(JSON.stringify({ nivel, msg, ...(ocultar({ ...base, ...campos }) as Campos) }));
  return {
    info: emitir("info"), warn: emitir("warn"), error: emitir("error"),
    hijo: (extra) => crearLogger({ ...base, ...extra }, escribir),
  };
}

export const loggerSilencioso: Logger = { info() {}, warn() {}, error() {}, hijo() { return loggerSilencioso; } };
