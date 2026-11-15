import { randomBytes } from "node:crypto";
import { TYP_TOKEN, type ReclamosAcceso } from "@plataforma/contratos";
import { SignJWT, type CryptoKey } from "jose";
import { ALGORITMO } from "./claves.ts";

/**
 * Token de acceso: JWT de vida corta que SOLO prueba "esta persona tiene acceso vigente ahora".
 * Cabecera: alg EdDSA, kid, typ "at+jwt". Reclamos: iss, aud (slug del producto), sub (id opaco), iat, exp, jti.
 * Sin datos personales. La hora entra por parámetro.
 */
export interface DatosToken { readonly iss: string; readonly aud: string; readonly sub: string; readonly ttlSegundos: number }

export async function firmarToken(d: DatosToken, kid: string, clave: CryptoKey | Uint8Array, ahora: Date): Promise<{ token: string; reclamos: ReclamosAcceso }> {
  const iat = Math.floor(ahora.getTime() / 1000);
  const reclamos: ReclamosAcceso = { iss: d.iss, aud: d.aud, sub: d.sub, iat, exp: iat + d.ttlSegundos, jti: randomBytes(16).toString("base64url") };
  const token = await new SignJWT({ ...reclamos })
    .setProtectedHeader({ alg: ALGORITMO, kid, typ: TYP_TOKEN })
    .sign(clave);
  return { token, reclamos };
}
