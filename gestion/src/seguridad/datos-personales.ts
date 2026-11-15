import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

/** Datos del titular: AES-256-GCM en reposo + índice ciego (HMAC) para agrupar sin descifrar. Claves: 32 bytes. */
export function cifrar(clave: Buffer, texto: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", clave, iv);
  const ct = Buffer.concat([c.update(texto, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join("$");
}

export function descifrar(clave: Buffer, guardado: string): string {
  const [v, iv, tag, ct] = guardado.split("$");
  if (v !== "v1" || !iv || !tag || !ct) throw new Error("formato de dato cifrado inválido");
  const d = createDecipheriv("aes-256-gcm", clave, Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
}

/** Normaliza (minúsculas, sin espacios) para que "Ana@X.com " y "ana@x.com" caigan en el mismo índice. */
export const indiceCiego = (claveIndice: Buffer, valor: string): string =>
  createHmac("sha256", claveIndice).update(valor.trim().toLowerCase()).digest("hex");
