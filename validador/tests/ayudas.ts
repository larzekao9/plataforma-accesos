import { firmarEntrega, hashPin, hashToken, CABECERAS_EVENTO, type Evento } from "@plataforma/contratos";
import { crearBasePglite, type BasePrueba } from "../../herramientas/base-prueba.ts";
import { crearLogger, crearMetricas } from "@plataforma/contratos";
import type { Deps, Enviar } from "../src/casos-uso/index.ts";
import { crearApiKey } from "../src/casos-uso/index.ts";
import type { ConfigValidador } from "../src/config/index.ts";
import type { Db } from "../src/datos/conexion.ts";
import * as esquema from "../src/datos/esquema.ts";
import { crearApp } from "../src/web/app.ts";
import type { Contexto } from "../src/web/contexto.ts";

export const CONFIG: ConfigValidador = {
  claveMaestra: Buffer.alloc(32, 5), pinSecreto: "p".repeat(40), eventosSecreto: "e".repeat(40),
  issuer: "https://acceso.test", gestionUrl: "https://gestion.test",
};

export interface Entorno {
  base: BasePrueba; db: Db; d: Deps; ctx: Contexto; app: ReturnType<typeof crearApp>;
  reloj: { ahora: Date }; confirmaciones: Array<{ url: string; body: string }>; lineas: string[];
  /** Respuesta de gestion a la confirmación (por defecto 200). "red" simula gestion apagado. */
  gestion: { responde: number | "red" };
  cerrar(): Promise<void>;
}

export async function crearEntorno(): Promise<Entorno> {
  const base = await crearBasePglite();
  const db = base.drizzle(esquema) as Db;
  const reloj = { ahora: new Date("2026-11-15T12:00:00Z") };
  const confirmaciones: Entorno["confirmaciones"] = [];
  const gestion: Entorno["gestion"] = { responde: 200 };
  const enviar: Enviar = async (url, init) => {
    confirmaciones.push({ url, body: init.body });
    if (gestion.responde === "red") throw new Error("ECONNREFUSED");
    return { status: gestion.responde };
  };
  const d: Deps = { db, config: CONFIG, reloj: () => reloj.ahora, enviar };
  const lineas: string[] = [];
  const contadoresRitmo = new Map<string, number>();
  const limitador = { consumir: async (clave: string, regla: { max: number; ventanaSegundos: number }) => { const n = (contadoresRitmo.get(clave) ?? 0) + 1; contadoresRitmo.set(clave, n); return n > regla.max ? regla.ventanaSegundos : 0; } };
  const ctx: Contexto = { deps: d, log: crearLogger({ servicio: "validador" }, (l) => lineas.push(l)), limitador, metricas: crearMetricas("validador"), metricasToken: "m".repeat(40) };
  return { base, db, d, ctx, app: crearApp(() => ctx), reloj, confirmaciones, lineas, gestion, cerrar: () => base.cerrar() };
}

let n = 0;
export const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
export const nuevoToken = () => Buffer.from(`enlace-secreto-${++n}`.padEnd(32, "z")).toString("base64url");

export interface Credencial { concesionId: string; token: string; pin: string; slug: string }

/** Construye un evento de gestion con hashes reales (igual que lo haría gestion). */
export function eventoEmitida(e: Entorno, o: Partial<{ slug: string; pin: string; ttl: number; vence: string | null; origen: string }> = {}): { evento: Evento; cred: Credencial } {
  const cred: Credencial = { concesionId: uuid(), token: nuevoToken(), pin: o.pin ?? "123456", slug: o.slug ?? "microcurso" };
  return {
    cred,
    evento: {
      tipo: "credencial.emitida", idempotency_key: `credencial.emitida:${cred.concesionId}`, emitido_en: e.reloj.ahora.toISOString(),
      carga: {
        concesion_id: cred.concesionId, producto_slug: cred.slug, producto_origen: o.origen ?? "https://microcurso.test/entrar",
        hash_token: hashToken(cred.token), hash_pin: hashPin(CONFIG.pinSecreto, cred.concesionId, cred.pin), vence: o.vence ?? null, ttl_token_segundos: o.ttl ?? 900,
      },
    },
  };
}

export const eventoCambio = (e: Entorno, tipo: "concesion.suspendida" | "concesion.reactivada" | "concesion.revocada", concesionId: string, k = Math.random().toString(36).slice(2, 10)): Evento => ({
  tipo, idempotency_key: `${tipo}:${concesionId}:${k}`, emitido_en: e.reloj.ahora.toISOString(), carga: { concesion_id: concesionId, actor_id: "adm" },
});

/** Entrega firmada como la haría el worker del outbox de gestion. */
export function entrega(e: Entorno, ev: Evento, o: { secreto?: string; marca?: number; cuerpo?: string; idem?: string } = {}) {
  const cuerpo = o.cuerpo ?? JSON.stringify(ev);
  const marca = o.marca ?? Math.floor(e.reloj.ahora.getTime() / 1000);
  return e.app.request("/v1/eventos", {
    method: "POST", body: cuerpo,
    headers: {
      "content-type": "application/json", [CABECERAS_EVENTO.marcaTiempo]: String(marca),
      [CABECERAS_EVENTO.firma]: firmarEntrega(o.secreto ?? CONFIG.eventosSecreto, marca, cuerpo), [CABECERAS_EVENTO.idempotencia]: o.idem ?? ev.idempotency_key,
    },
  });
}

export async function darDeAlta(e: Entorno, o: Parameters<typeof eventoEmitida>[1] = {}): Promise<Credencial> {
  const { evento, cred } = eventoEmitida(e, o);
  const r = await entrega(e, evento);
  if (r.status !== 200) throw new Error(`alta falló: ${r.status} ${await r.text()}`);
  return cred;
}

let ip = 0;
/** Cada llamada usa una IP distinta para no chocar con el límite por IP salvo que la prueba lo quiera. */
export const pinPost = (e: Entorno, token: string, pin: string, direccion = `10.0.0.${++ip}`) =>
  e.app.request(`/a/${token}`, { method: "POST", body: new URLSearchParams({ pin }), headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": direccion } });

export const crearKey = (e: Entorno, slug: string) => crearApiKey(e.d, slug);

export const validar = (e: Entorno, token: string, apiKey: string | null) =>
  e.app.request("/v1/validar", { method: "POST", body: JSON.stringify({ token }), headers: { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) } });

/** Extrae el access_token del formulario de redirección. */
export const tokenDePagina = (html: string): string | null => /name="access_token" value="([^"]+)"/.exec(html)?.[1] ?? null;
