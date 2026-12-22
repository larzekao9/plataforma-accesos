import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

/**
 * Almacén en disco de archivos del módulo de ventas (QR, comprobantes, fotos, videos).
 * Escritura atómica: escribe a un temporal, renombra y recién después se guarda la fila en BD.
 */
export const MAX_BYTES_IMAGEN_VENTA = 5 * 1024 * 1024;
export const MAX_BYTES_VIDEO_VENTA = 16 * 1024 * 1024;

export type CategoriaArchivoVenta = "qr" | "comprobantes" | "medios";

export function detectarMimePorBytes(buf: Buffer): "image/jpeg" | "image/png" | "video/mp4" | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) {
    return "image/png";
  }
  // Contenedor ISO BMFF / MP4: bytes 4..7 = "ftyp"
  if (buf.length >= 12 && buf.subarray(4, 8).toString("ascii") === "ftyp") return "video/mp4";
  return null;
}

export function sha256Hex(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

function extensionDe(mime: string): string {
  if (mime === "image/jpeg") return "jpg";
  if (mime === "image/png") return "png";
  if (mime === "video/mp4") return "mp4";
  return "bin";
}

export async function guardarArchivoVenta(
  dirBase: string,
  categoria: CategoriaArchivoVenta,
  buf: Buffer,
  mime: string,
): Promise<{ clave: string; sha256: string; bytes: number }> {
  const sub = join(dirBase, categoria);
  await mkdir(sub, { recursive: true, mode: 0o700 });
  const nombre = `${randomBytes(16).toString("hex")}.${extensionDe(mime)}`;
  const final = join(sub, nombre);
  const temporal = join(sub, `.tmp-${nombre}`);
  await writeFile(temporal, buf, { mode: 0o600 });
  await rename(temporal, final);
  return { clave: `${categoria}/${nombre}`, sha256: sha256Hex(buf), bytes: buf.length };
}

function resolverRutaSegura(dirBase: string, clave: string): string {
  const partes = clave.split("/");
  if (partes.length !== 2 || !["qr", "comprobantes", "medios"].includes(partes[0]!)) {
    throw new Error("clave de archivo inválida");
  }
  const nombre = basename(partes[1]!);
  if (!/^[a-f0-9]{32}\.(jpg|png|mp4|bin)$/.test(nombre)) throw new Error("nombre de archivo inválido");
  return join(dirBase, partes[0]!, nombre);
}

export async function leerArchivoVenta(dirBase: string, clave: string): Promise<Buffer> {
  return readFile(resolverRutaSegura(dirBase, clave));
}

export async function borrarArchivoVenta(dirBase: string, clave: string): Promise<void> {
  try { await unlink(resolverRutaSegura(dirBase, clave)); } catch { /* ya borrado */ }
}
