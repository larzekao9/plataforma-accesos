import { TYP_TOKEN, errorApp } from "@plataforma/contratos";
import type { z } from "zod";
import { and, eq } from "drizzle-orm";
import { jwtVerify, errors } from "jose";
import type { ValidarRespuestaSchema } from "@plataforma/contratos";
import { apiKeysProducto, credenciales } from "../datos/esquema.ts";
import { motivoDeRechazo } from "../dominio/index.ts";
import { hashApiKey, nuevaApiKey, pareceApiKey } from "../seguridad/apikeys.ts";
import { ALGORITMO } from "../seguridad/claves.ts";
import { conjuntoLocal } from "./claves.ts";
import type { Deps } from "./comun.ts";

export type RespuestaValidar = z.infer<typeof ValidarRespuestaSchema>;

/** Autentica al PRODUCTO con su API key (Authorization: Bearer pak_…). Devuelve el slug al que pertenece. */
export async function productoDeApiKey(d: Deps, cabecera: string | null): Promise<string> {
  const m = /^Bearer (.+)$/.exec(cabecera ?? "");
  if (!m || !pareceApiKey(m[1]!)) throw errorApp("api_key");
  const [k] = await d.db.select().from(apiKeysProducto).where(and(eq(apiKeysProducto.hash, hashApiKey(m[1]!)), eq(apiKeysProducto.estado, "ACTIVA")));
  if (!k) throw errorApp("api_key");
  await d.db.update(apiKeysProducto).set({ ultimoUso: d.reloj() }).where(eq(apiKeysProducto.id, k.id));
  return k.productoSlug;
}

/**
 * POST /v1/validar — "¿este token sigue valiendo AHORA?". A diferencia de la verificación offline del SDK, consulta el
 * estado actual de la credencial: la suspensión o revocación se nota de inmediato. Un producto solo puede validar
 * tokens de SU `aud` (el slug de su API key).
 */
export async function validarToken(d: Deps, cabeceraAuth: string | null, token: string): Promise<RespuestaValidar> {
  const slug = await productoDeApiKey(d, cabeceraAuth);
  let sub: string, exp: number;
  try {
    const { payload } = await jwtVerify(token, await conjuntoLocal(d), {
      algorithms: [ALGORITMO], issuer: d.config.issuer, audience: slug, typ: TYP_TOKEN, currentDate: d.reloj(), requiredClaims: ["sub", "exp", "jti"],
    });
    sub = payload.sub!; exp = payload.exp!;
  } catch (e) {
    return { valido: false, motivo: e instanceof errors.JWTExpired ? "vencido" : "invalido" };
  }
  const [c] = await d.db.select().from(credenciales).where(eq(credenciales.concesionId, sub));
  if (!c || c.productoSlug !== slug) return { valido: false, motivo: "invalido" };
  const motivo = motivoDeRechazo({ estado: c.estado, vence: c.vence, bloqueadoHasta: null }, d.reloj());
  if (motivo === "revocado" || motivo === "suspendido" || motivo === "vencido") return { valido: false, motivo };
  return { valido: true, sub, aud: slug, exp, version_sesion: c.versionSesion };
}

/** Alta de una API key para un producto (por consola). La clave en claro se devuelve UNA vez; en la base solo su hash. */
export async function crearApiKey(d: Deps, productoSlug: string): Promise<string> {
  const clave = nuevaApiKey();
  await d.db.insert(apiKeysProducto).values({ productoSlug, hash: hashApiKey(clave) });
  return clave;
}

export async function revocarApiKeys(d: Deps, productoSlug: string): Promise<number> {
  const r = await d.db.update(apiKeysProducto).set({ estado: "REVOCADA" }).where(and(eq(apiKeysProducto.productoSlug, productoSlug), eq(apiKeysProducto.estado, "ACTIVA"))).returning({ id: apiKeysProducto.id });
  return r.length;
}
