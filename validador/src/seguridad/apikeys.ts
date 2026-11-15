import { createHash, randomBytes } from "node:crypto";

/** API key por producto: 256 bits aleatorios con prefijo reconocible. En la base solo queda su SHA-256. */
export const PREFIJO_API_KEY = "pak_";
export const nuevaApiKey = (): string => PREFIJO_API_KEY + randomBytes(32).toString("base64url");
export const hashApiKey = (clave: string): string => createHash("sha256").update(clave).digest("hex");
export const pareceApiKey = (v: string): boolean => /^pak_[A-Za-z0-9_-]{43}$/.test(v);
