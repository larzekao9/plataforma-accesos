/** Configuración del validador leída del entorno. Los secretos nunca se imprimen (ni en errores). */
export interface ConfigValidador {
  readonly claveMaestra: Buffer;
  readonly pinSecreto: string;
  readonly eventosSecreto: string;
  readonly issuer: string;
  /** URL base de gestion para la confirmación de activación. Si falta, no se confirma (el cliente entra igual). */
  readonly gestionUrl: string | null;
}
type Env = Record<string, string | undefined>;
const falta = (n: string) => new Error(`Falta la variable de entorno ${n} (ver .env.example)`);
function texto(env: Env, n: string, minimo = 32): string {
  const v = env[n];
  if (!v) throw falta(n);
  if (v.length < minimo) throw new Error(`${n} es demasiado corta (mínimo ${minimo} caracteres)`);
  return v;
}
export function leerConfig(env: Env = process.env): ConfigValidador {
  const m = env.VALIDADOR_CLAVE_MAESTRA;
  if (!m) throw falta("VALIDADOR_CLAVE_MAESTRA");
  const claveMaestra = Buffer.from(m, "base64");
  if (claveMaestra.length !== 32) throw new Error("VALIDADOR_CLAVE_MAESTRA debe ser de 32 bytes en base64");
  const issuer = env.VALIDADOR_ISSUER;
  if (!issuer) throw falta("VALIDADOR_ISSUER");
  return {
    claveMaestra, pinSecreto: texto(env, "PIN_HMAC_SECRETO"), eventosSecreto: texto(env, "EVENTOS_HMAC_SECRETO"),
    issuer: issuer.replace(/\/+$/, ""), gestionUrl: env.GESTION_URL ? env.GESTION_URL.replace(/\/+$/, "") : null,
  };
}
