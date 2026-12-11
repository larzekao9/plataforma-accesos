import { TYP_TOKEN, errorApp } from "@plataforma/contratos";
import type { z } from "zod";
import { and, eq, isNull, lt, or } from "drizzle-orm";
import { jwtVerify, errors } from "jose";
import type { EntrarRespuestaSchema, RenovarRespuestaSchema, ValidarRespuestaSchema } from "@plataforma/contratos";
import { apiKeysProducto, credenciales } from "../datos/esquema.ts";
import { motivoDeRechazo } from "../dominio/index.ts";
import { hashApiKey, nuevaApiKey, pareceApiKey } from "../seguridad/apikeys.ts";
import { ALGORITMO } from "../seguridad/claves.ts";
import { firmarToken } from "../seguridad/tokens.ts";
import { claveActiva, conjuntoLocal } from "./claves.ts";
import { intentarPin } from "./portal.ts";
import type { Deps } from "./comun.ts";

export type RespuestaValidar = z.infer<typeof ValidarRespuestaSchema>;
export type RespuestaRenovar = z.infer<typeof RenovarRespuestaSchema>;
export type RespuestaEntrar = z.infer<typeof EntrarRespuestaSchema>;

/** Autentica al PRODUCTO con su API key (Authorization: Bearer pak_…). Devuelve el slug al que pertenece. */
export async function productoDeApiKey(d: Deps, cabecera: string | null): Promise<string> {
  const m = /^Bearer (.+)$/.exec(cabecera ?? "");
  if (!m || !pareceApiKey(m[1]!)) throw errorApp("api_key");
  const [k] = await d.db.select().from(apiKeysProducto).where(and(eq(apiKeysProducto.hash, hashApiKey(m[1]!)), eq(apiKeysProducto.estado, "ACTIVA")));
  if (!k) throw errorApp("api_key");
  // No escribir en PostgreSQL en cada petición: como máximo una actualización cada 5 minutos por API key.
  // El predicado condicional hace que varias peticiones concurrentes no generen escrituras redundantes.
  const ahora = d.reloj();
  const ultimoUmbral = new Date(ahora.getTime() - 5 * 60_000);
  if (!k.ultimoUso || k.ultimoUso < ultimoUmbral) await d.db.update(apiKeysProducto).set({ ultimoUso: ahora }).where(and(
    eq(apiKeysProducto.id, k.id),
    or(isNull(apiKeysProducto.ultimoUso), lt(apiKeysProducto.ultimoUso, ultimoUmbral)),
  ));
  return k.productoSlug;
}

/**
 * POST /v1/validar — "¿este token sigue valiendo AHORA?". A diferencia de la verificación offline del SDK, consulta el
 * estado actual de la credencial: la suspensión o revocación se nota de inmediato. Un producto solo puede validar
 * tokens de SU `aud` (el slug de su API key).
 */
type Verificado = { ok: true; sub: string; exp: number; c: typeof credenciales.$inferSelect } | { ok: false; motivo: "vencido" | "suspendido" | "revocado" | "invalido" };

/** Verifica firma y reclamos del token para ESTE producto y busca el estado ACTUAL de su credencial. */
async function verificarParaProducto(d: Deps, slug: string, token: string): Promise<Verificado> {
  let sub: string, exp: number;
  try {
    const { payload } = await jwtVerify(token, await conjuntoLocal(d), {
      algorithms: [ALGORITMO], issuer: d.config.issuer, audience: slug, typ: TYP_TOKEN, currentDate: d.reloj(), requiredClaims: ["sub", "exp", "jti"],
    });
    sub = payload.sub!; exp = payload.exp!;
  } catch (e) {
    return { ok: false, motivo: e instanceof errors.JWTExpired ? "vencido" : "invalido" };
  }
  const [c] = await d.db.select().from(credenciales).where(eq(credenciales.concesionId, sub));
  if (!c || c.productoSlug !== slug) return { ok: false, motivo: "invalido" };
  const motivo = motivoDeRechazo({ estado: c.estado, vence: c.vence, bloqueadoHasta: null }, d.reloj());
  if (motivo === "revocado" || motivo === "suspendido" || motivo === "vencido") return { ok: false, motivo };
  return { ok: true, sub, exp, c };
}

/**
 * POST /v1/validar — "¿este token sigue valiendo AHORA?". A diferencia de la verificación offline del SDK, consulta el
 * estado actual de la credencial: la suspensión o revocación se nota de inmediato. Un producto solo puede validar
 * tokens de SU `aud` (el slug de su API key).
 */
export async function validarToken(d: Deps, cabeceraAuth: string | null, token: string): Promise<RespuestaValidar> {
  const slug = await productoDeApiKey(d, cabeceraAuth);
  const v = await verificarParaProducto(d, slug, token);
  return v.ok ? { valido: true, sub: v.sub, aud: slug, exp: v.exp, version_sesion: v.c.versionSesion } : { valido: false, motivo: v.motivo };
}

/**
 * POST /v1/renovar — el producto pide un token NUEVO sin molestar al cliente (sin PIN). Condiciones: el token presentado
 * todavía no venció, es de este producto y la credencial sigue vigente. Aquí es donde, como máximo, se nota una
 * suspensión o revocación en los productos que solo verifican offline.
 */
export async function renovarToken(d: Deps, cabeceraAuth: string | null, token: string): Promise<RespuestaRenovar> {
  const slug = await productoDeApiKey(d, cabeceraAuth);
  const v = await verificarParaProducto(d, slug, token);
  if (!v.ok) return { renovado: false, motivo: v.motivo };
  const firmar = await claveActiva(d);
  const nuevo = await firmarToken({ iss: d.config.issuer, aud: slug, sub: v.sub, ttlSegundos: v.c.ttlTokenSegundos }, firmar.kid, firmar.clave, d.reloj());
  return { renovado: true, token: nuevo.token, exp: nuevo.reclamos.exp, version_sesion: v.c.versionSesion };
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

/**
 * POST /v1/entrar — el PIN se pidió DENTRO del producto. Misma verificación que el portal (bloqueo progresivo, estado, token),
 * pero la llamada la hace el servidor del producto con su API key. Un producto solo puede canjear enlaces de SU producto.
 * Siempre responde 200 con `{ ok }`: el cliente final no distingue enlace falso de PIN malo (`credenciales`).
 */
export async function entrarDesdeProducto(d: Deps, cabeceraAuth: string | null, enlace: string, pin: string): Promise<RespuestaEntrar> {
  const slug = await productoDeApiKey(d, cabeceraAuth);
  const r = await intentarPin(d, enlace, pin, slug);
  switch (r.tipo) {
    case "ok": return { ok: true, token: r.token, exp: r.exp };
    case "incorrecto": return { ok: false, error: "credenciales" };
    case "bloqueado": return { ok: false, error: "bloqueado", minutos: r.minutos };
    case "rechazado": return { ok: false, error: r.motivo };
  }
}
