import { createHash, createHmac, timingSafeEqual } from "node:crypto";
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
 */
export const hashPin = (secreto: string, concesionId: string, pin: string): string =>
  createHmac("sha256", secreto).update(`pin:${concesionId}:${pin}`).digest("hex");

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
