import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { exportJWK, generateKeyPair, importJWK, type JWK, type CryptoKey } from "jose";

/**
 * Claves de firma. Algoritmo EdDSA (Ed25519). La clave PRIVADA se guarda cifrada (AES-256-GCM) con la clave maestra
 * del entorno y ligada a su `kid` (AAD): una fila copiada con otro kid no descifra. La maestra NUNCA está en la base.
 */
export const ALGORITMO = "EdDSA" as const;

export function cifrarPrivada(maestra: Buffer, kid: string, jwk: JWK): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", maestra, iv);
  c.setAAD(Buffer.from(kid));
  const ct = Buffer.concat([c.update(JSON.stringify(jwk), "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join("$");
}

export function descifrarPrivada(maestra: Buffer, kid: string, guardado: string): JWK {
  const [v, iv, tag, ct] = guardado.split("$");
  if (v !== "v1" || !iv || !tag || !ct) throw new Error("clave privada con formato inválido");
  const d = createDecipheriv("aes-256-gcm", maestra, Buffer.from(iv, "base64url"));
  d.setAAD(Buffer.from(kid));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8")) as JWK;
}

export interface ParNuevo { kid: string; publica: JWK; privadaCifrada: string }

export async function generarPar(maestra: Buffer, kid: string = `k-${randomBytes(8).toString("hex")}`): Promise<ParNuevo> {
  const { publicKey, privateKey } = await generateKeyPair(ALGORITMO, { crv: "Ed25519", extractable: true });
  const publica = { ...(await exportJWK(publicKey)), kid, alg: ALGORITMO, use: "sig" };
  return { kid, publica, privadaCifrada: cifrarPrivada(maestra, kid, await exportJWK(privateKey)) };
}

export async function importarPrivada(maestra: Buffer, kid: string, guardado: string): Promise<CryptoKey | Uint8Array> {
  return importJWK(descifrarPrivada(maestra, kid, guardado), ALGORITMO);
}
