import { jwtVerify, SignJWT } from "jose";
import type { Rol } from "../dominio/index.ts";

/** Sesión del personal: JWT HS256 firmado con jose. La hora entra por parámetro. */
export const TTL_SESION_SEGUNDOS = 8 * 60 * 60;
const ISS = "plataforma-gestion";
const AUD = "gestion-panel";

export interface SesionPersonal { readonly sub: string; readonly rol: Rol }

const clave = (secreto: string) => new TextEncoder().encode(secreto);

export async function firmarSesion(s: SesionPersonal, secreto: string, ahora: Date, ttl = TTL_SESION_SEGUNDOS): Promise<string> {
  const iat = Math.floor(ahora.getTime() / 1000);
  return new SignJWT({ rol: s.rol })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(s.sub).setIssuer(ISS).setAudience(AUD).setIssuedAt(iat).setExpirationTime(iat + ttl)
    .sign(clave(secreto));
}

export async function leerSesion(token: string, secreto: string, ahora: Date): Promise<SesionPersonal | null> {
  try {
    const { payload } = await jwtVerify(token, clave(secreto), { algorithms: ["HS256"], issuer: ISS, audience: AUD, currentDate: ahora });
    if (typeof payload.sub !== "string" || (payload.rol !== "administrador" && payload.rol !== "vendedor")) return null;
    return { sub: payload.sub, rol: payload.rol };
  } catch {
    return null;
  }
}
