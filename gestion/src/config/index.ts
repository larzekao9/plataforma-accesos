/** Configuración del servicio leída del entorno. Los secretos nunca se imprimen (ni en errores). */
export interface ConfigGestion {
  readonly claveDatos: Buffer;
  readonly claveIndice: Buffer;
  readonly sesionSecreto: string;
  readonly eventosSecreto: string;
  readonly pinSecreto: string;
  /** URL interna para las entregas del outbox. */
  readonly validadorUrl: string;
  /** URL pública del portal; si falta, se conserva la URL anterior. */
  readonly validadorUrlPublica?: string;
}

type Env = Record<string, string | undefined>;
const falta = (n: string) => new Error(`Falta la variable de entorno ${n} (ver .env.example)`);

function texto(env: Env, n: string, minimo = 32): string {
  const v = env[n];
  if (!v) throw falta(n);
  if (v.length < minimo) throw new Error(`${n} es demasiado corta (mínimo ${minimo} caracteres)`);
  return v;
}
function clave32(env: Env, n: string): Buffer {
  const v = env[n];
  if (!v) throw falta(n);
  const b = Buffer.from(v, "base64");
  if (b.length !== 32) throw new Error(`${n} debe ser de 32 bytes en base64`);
  return b;
}

/** Solo un origen HTTPS, sin credenciales, ruta, query ni fragmento. */
function urlPublica(valor: string): string {
  const error = () => new Error("VALIDADOR_URL_PUBLICA debe ser un origen HTTPS sin credenciales, ruta, query ni fragmento");
  if (!/^https:\/\/[^/?#\\\s]+\/*$/i.test(valor)) throw error();
  let url: URL;
  try { url = new URL(valor); } catch { throw error(); }
  if (url.protocol !== "https:" || url.username || url.password || url.pathname.replace(/\/+$/, "") || url.search || url.hash) throw error();
  return url.origin;
}

export function leerConfig(env: Env = process.env): ConfigGestion {
  const validadorUrl = env.VALIDADOR_URL;
  if (!validadorUrl) throw falta("VALIDADOR_URL");
  return {
    claveDatos: clave32(env, "GESTION_CLAVE_DATOS"),
    claveIndice: clave32(env, "GESTION_CLAVE_INDICE"),
    sesionSecreto: texto(env, "GESTION_SESION_SECRETO"),
    eventosSecreto: texto(env, "EVENTOS_HMAC_SECRETO"),
    pinSecreto: texto(env, "PIN_HMAC_SECRETO"),
    validadorUrl: validadorUrl.replace(/\/+$/, ""),
    validadorUrlPublica: env.VALIDADOR_URL_PUBLICA ? urlPublica(env.VALIDADOR_URL_PUBLICA) : validadorUrl.replace(/\/+$/, ""),
  };
}
