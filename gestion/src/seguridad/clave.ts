import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

type OpcionesScrypt = { N: number; r: number; p: number; maxmem: number };
const derivar = promisify(scrypt) as (clave: string, sal: Buffer, largo: number, opts: OpcionesScrypt) => Promise<Buffer>;

/**
 * Contraseñas del personal con scrypt. Formato: `scrypt$N$sal$hash` (base64).
 * N = 2^17 por defecto (mínimo OWASP, ~128 MiB por cálculo, como en microcurso). El N va dentro del hash,
 * así que subir el costo no invalida los hashes viejos. Las pruebas pasan un N bajo para no tardar.
 */
export const N_POR_DEFECTO = 2 ** 17;
const N_MINIMO = 2 ** 14;
const N_MAXIMO = 2 ** 18; // tope: un valor corrupto no puede agotar la memoria
const R = 8, P = 1, LARGO = 64;
export const LARGO_MINIMO_CLAVE = 10;

const memoriaPara = (n: number) => 128 * n * R * 2;
export const claveValida = (c: unknown): c is string => typeof c === "string" && c.length >= LARGO_MINIMO_CLAVE && c.length <= 200;

export async function hashClave(clave: string, n: number = N_POR_DEFECTO): Promise<string> {
  const sal = randomBytes(16);
  const h = await derivar(clave, sal, LARGO, { N: n, r: R, p: P, maxmem: memoriaPara(n) });
  return `scrypt$${n}$${sal.toString("base64")}$${h.toString("base64")}`;
}

export async function verificarClave(clave: string, guardado: string): Promise<boolean> {
  const [esquema, nTxt, salTxt, hashTxt] = guardado.split("$");
  const n = Number(nTxt);
  if (esquema !== "scrypt" || !salTxt || !hashTxt || !Number.isInteger(n) || n < N_MINIMO || n > N_MAXIMO || (n & (n - 1)) !== 0) return false;
  const esperado = Buffer.from(hashTxt, "base64");
  const h = await derivar(clave, Buffer.from(salTxt, "base64"), esperado.length, { N: n, r: R, p: P, maxmem: memoriaPara(n) });
  return h.length === esperado.length && timingSafeEqual(h, esperado);
}

/** Hash "señuelo" fijo: se verifica contra él cuando el usuario no existe, para no delatarlo por el tiempo de respuesta. */
export const HASH_SENUELO = `scrypt$${N_MINIMO}$AAAAAAAAAAAAAAAAAAAAAA==$${Buffer.alloc(LARGO).toString("base64")}`;
