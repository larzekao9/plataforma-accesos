import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { crearLogger, crearMetricas } from "@plataforma/contratos";
import { iniciarSesion } from "../src/casos-uso/index.ts";
import { conNivelDeLead, firmarLlamadaBandeja } from "../src/web/canal-bandeja.ts";
import type { Contexto } from "../src/web/contexto.ts";
import { crearLimitadorGestion } from "../src/web/limitador.ts";
import { COOKIE_SESION } from "../src/web/manejar.ts";
import { crearRutas } from "../src/web/rutas.ts";
import { CONFIG_PRUEBA, crearEntorno, escenario, type Entorno } from "./ayudas.ts";

let e: Entorno;
let ctx: Contexto;
let rutas: ReturnType<typeof crearRutas>;
let cookieAdmin = "";
let cookieVendedor = "";

beforeAll(async () => {
  e = await crearEntorno();
  ctx = {
    deps: e.d,
    log: crearLogger({ servicio: "gestion-test", salida: () => {} }),
    limitador: crearLimitadorGestion(e.db, CONFIG_PRUEBA.pinSecreto),
    metricas: crearMetricas("gestion-test"),
    cronSecreto: null,
    cookieSegura: false,
  };
  rutas = crearRutas(() => ctx);
  const sAdmin = await iniciarSesion(e.d, { usuario: "admin", clave: "clave-admin-123" });
  cookieAdmin = `${COOKIE_SESION}=${encodeURIComponent(sAdmin.token)}`;
  const esc = await escenario(e);
  const sVend = await iniciarSesion(e.d, { usuario: esc.v.usuario, clave: "clave-vendedor-123" });
  cookieVendedor = `${COOKIE_SESION}=${encodeURIComponent(sVend.token)}`;
});

afterAll(async () => { await e.cerrar(); });

describe("panel de ventas y SSE en vivo (F3)", () => {
  test("el vendedor recibe 403 en todas las rutas de ventas", async () => {
    const req = new Request("http://127.0.0.1:3100/api/ventas/resumen", { headers: { cookie: cookieVendedor } });
    const res = await rutas.ventas.resumen(req);
    expect(res.status).toBe(403);
  });

  test("el administrador consulta resumen, pedidos, clientes, ingresos y negocio", async () => {
    for (const [fn, path] of [
      [rutas.ventas.resumen, "/api/ventas/resumen"],
      [rutas.ventas.pedidos, "/api/ventas/pedidos"],
      [rutas.ventas.clientes, "/api/ventas/clientes"],
      [rutas.ventas.ingresos, "/api/ventas/ingresos?periodo=hoy"],
      [rutas.ventas.negocioLeer, "/api/ventas/negocio"],
      [rutas.ventas.fichasListar, "/api/ventas/fichas"],
    ] as const) {
      const res = await fn(new Request(`http://127.0.0.1:3100${path}`, { headers: { cookie: cookieAdmin } }));
      expect(res.status, path).toBe(200);
    }
  });

  test("GET /api/en-vivo devuelve cabeceras SSE sin que manejar pise cache-control", async () => {
    const ac = new AbortController();
    const req = new Request("http://127.0.0.1:3100/api/en-vivo", {
      headers: { cookie: cookieAdmin },
      signal: ac.signal,
    });
    const res = await rutas.enVivo(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(res.headers.get("cache-control")).toBe("no-cache, no-transform");
    expect(res.headers.get("x-accel-buffering")).toBe("no");
    ac.abort();
  });

  test("firmarLlamadaBandeja calcula el HMAC exacto esperado por el agente", () => {
    const secreto = "secreto-prueba-bandeja-123456";
    const ts = "1700000000";
    const ruta = "/arm/bandeja/conversaciones/c1/responder";
    const cuerpo = JSON.stringify({ texto: "Hola" });
    const esperada = `sha256=${createHmac("sha256", secreto).update(`${ts}.POST ${ruta}\nkaxor\n${cuerpo}`).digest("hex")}`;
    expect(firmarLlamadaBandeja(secreto, ts, "POST", ruta, "kaxor", cuerpo)).toBe(esperada);
  });

  test("la lista de chats suma el nivel del cliente y sale igual si el agente no responde", async () => {
    const config = { ...CONFIG_PRUEBA, agenteUrl: "http://agente.prueba", agenteSecreto: "secreto-prueba-bandeja-123456" };
    const chats = [{ id: "1" }, { id: "2" }];
    const responde = (async () => Response.json({ conversaciones: [{ id: "1", nivel: "caliente", seguimiento: "enviado" }] })) as typeof fetch;
    expect(await conNivelDeLead(config, chats, new Date(), responde)).toEqual([
      { id: "1", nivel: "caliente", seguimiento: "enviado", resumen: null, recordatorio: null }, { id: "2", nivel: null, seguimiento: null, resumen: null, recordatorio: null },
    ]);
    const caido = (async () => { throw new Error("sin red"); }) as typeof fetch;
    expect((await conNivelDeLead(config, chats, new Date(), caido)).map((c) => c.nivel)).toEqual([null, null]);
  });
});
