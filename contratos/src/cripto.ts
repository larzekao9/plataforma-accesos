import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { TOLERANCIA_MARCA_SEGUNDOS } from "./eventos.ts";

/**
 * Funciones criptográficas que AMBOS servicios deben calcular igual (por eso viven en contratos).
 * Nunca se guarda ni se registra el token ni el PIN en claro: solo estos hashes.
 */

/** Token del link: 256 bits aleatorios → solo se guarda su SHA-256 (alta entropía: no necesita sal). */
export const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

/**
 * PIN de 6 dígitos: HMAC-SHA-256 con un secreto de servidor (un PIN solo tiene 10^6 valores, así que
 * sin el secreto un hash filtrado se rompería al instante). Va atado a la concesión.
 * IDÉNTICO al esquema de microcurso (`HMAC(clave, id + ":" + pin)`): si `PIN_HMAC_SECRETO` es la `CLAVE_SERVIDOR` de
 * microcurso, los hashes de PIN ya guardados allí valen aquí sin que nadie tenga que cambiar su PIN (fase 6).
 */
export const hashPin = (secreto: string, concesionId: string, pin: string): string =>
  createHmac("sha256", secreto).update(`${concesionId}:${pin}`).digest("hex");

/** API key por producto: 256 bits aleatorios con prefijo reconocible. En la base solo queda su SHA-256. */
export const PREFIJO_API_KEY = "pak_";
export const nuevaApiKey = (): string => PREFIJO_API_KEY + randomBytes(32).toString("base64url");
export const hashApiKey = (clave: string): string => createHash("sha256").update(clave).digest("hex");
export const pareceApiKey = (v: string): boolean => /^pak_[A-Za-z0-9_-]{43}$/.test(v);

/** Comparación en tiempo constante de dos hashes hexadecimales. */
export function hexIguales(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Firma de una entrega: HMAC-SHA-256 sobre `${marca}.${cuerpo}` (la marca va dentro de lo firmado). */
export const firmarEntrega = (secreto: string, marcaSegundos: number, cuerpo: string): string =>
  createHmac("sha256", secreto).update(`${marcaSegundos}.${cuerpo}`).digest("hex");

export type ResultadoVerificacion = "ok" | "firma_invalida" | "marca_fuera_de_tolerancia" | "marca_invalida";

/** Verifica firma y frescura (anti-repetición). La hora entra por parámetro. */
export function verificarEntrega(p: {
  secreto: string; firma: string | null | undefined; marca: string | null | undefined; cuerpo: string;
  ahoraSegundos: number; toleranciaSegundos?: number;
}): ResultadoVerificacion {
  const marca = Number(p.marca);
  if (!p.marca || !Number.isInteger(marca) || marca <= 0) return "marca_invalida";
  if (!p.firma || !hexIguales(firmarEntrega(p.secreto, marca, p.cuerpo), p.firma)) return "firma_invalida";
  const tol = p.toleranciaSegundos ?? TOLERANCIA_MARCA_SEGUNDOS;
  return Math.abs(p.ahoraSegundos - marca) > tol ? "marca_fuera_de_tolerancia" : "ok";
}
