/** Configuración del servicio leída del entorno. Los secretos nunca se imprimen (ni en errores). */
export interface ConfigGestion {
  readonly claveDatos: Buffer;
  readonly claveIndice: Buffer;
  readonly sesionSecreto: string;
  readonly eventosSecreto: string;
  readonly pinSecreto: string;
  readonly validadorUrl: string;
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
  };
}
