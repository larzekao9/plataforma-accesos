import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { CABECERAS_EVENTO, firmarEntrega } from "@plataforma/contratos";
import { crearVendedor, crearProducto, asignarProducto, claveEmision } from "../src/casos-uso/index.ts";
import { crearLogger } from "../src/registro/log.ts";
import { crearLimitador } from "../src/web/ritmo.ts";
import { crearRutas } from "../src/web/rutas.ts";
import type { Contexto } from "../src/web/contexto.ts";
import { crearEntorno, CONFIG_PRUEBA, type Entorno } from "./ayudas.ts";

let e: Entorno;
let lineas: string[];
let ctx: Contexto;
let r: ReturnType<typeof crearRutas>;
const BASE = "http://gestion.test";

beforeAll(async () => {
  e = await crearEntorno();
  lineas = [];
  ctx = { deps: e.d, log: crearLogger({ servicio: "gestion" }, (l) => lineas.push(l)), limitador: crearLimitador(), cronSecreto: "c".repeat(40), cookieSegura: false };
  r = crearRutas(() => ctx);
});
afterAll(async () => { await e.cerrar(); });
afterEach(() => vi.unstubAllGlobals());

const peticion = (metodo: string, ruta: string, o: { cuerpo?: unknown; cookie?: string; cabeceras?: Record<string, string> } = {}) =>
  new Request(BASE + ruta, {
    method: metodo,
    headers: { "content-type": "application/json", host: "gestion.test", ...(o.cookie ? { cookie: o.cookie } : {}), ...o.cabeceras },
    body: o.cuerpo === undefined ? undefined : typeof o.cuerpo === "string" ? o.cuerpo : JSON.stringify(o.cuerpo),
  });
const ctxId = (id: string) => ({ params: Promise.resolve({ id }) });

async function entrar(usuario: string, clave: string): Promise<string> {
  const res = await r.login(peticion("POST", "/api/login", { cuerpo: { usuario, clave } }));
  expect(res.status).toBe(200);
  const sc = res.headers.get("set-cookie")!;
  expect(sc).toMatch(/HttpOnly/);
  expect(sc).toMatch(/SameSite=Strict/);
  return sc.split(";")[0]!;
}

describe("sesión y permisos en la API", () => {
  test("sin sesión: 401 con error unificado e id de petición", async () => {
    const res = await r.productos.listar(peticion("GET", "/api/productos"));
    expect(res.status).toBe(401);
    const b = await res.json();
    expect(b).toMatchObject({ error: "sesion" });
    expect(b.id_peticion).toBe(res.headers.get("x-request-id"));
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  test("login admin → cookie HttpOnly; /yo; logout borra la cookie", async () => {
    const cookie = await entrar("admin", "clave-admin-123");
    const yo = await (await r.yo(peticion("GET", "/api/yo", { cookie }))).json();
    expect(yo).toMatchObject({ rol: "administrador", nombre: "Admin" });
    const fin = await r.logout(peticion("POST", "/api/logout", { cookie }));
    expect(fin.headers.get("set-cookie")).toMatch(/Max-Age=0/);
  });

  test("el vendedor recibe 403 en acciones de administrador y 401 con cookie falsa", async () => {
    await crearVendedor(e.d, e.admin, { usuario: "vrutas", nombre: "Vrutas", clave: "clave-vend-123" });
    const cookie = await entrar("vrutas", "clave-vend-123");
    for (const [fn, req] of [
      [r.productos.crear, peticion("POST", "/api/productos", { cookie, cuerpo: { slug: "zz", nombre: "ZZ", tipo: "html", origen: "https://z.test" } })],
      [r.vendedores.listar, peticion("GET", "/api/vendedores", { cookie })],
      [r.auditoria, peticion("GET", "/api/auditoria", { cookie })],
      [r.asignaciones.crear, peticion("POST", "/api/asignaciones", { cookie, cuerpo: { producto_id: crypto.randomUUID(), vendedor_id: crypto.randomUUID(), cupo_total: 1 } })],
    ] as const) {
      expect((await fn(req)).status).toBe(403);
    }
    expect((await r.productos.listar(peticion("GET", "/api/productos", { cookie: "gestion_sesion=falsa" }))).status).toBe(401);
  });

  test("entrada inválida: 400; id que no es uuid: 404", async () => {
    const cookie = await entrar("admin", "clave-admin-123");
    expect((await r.productos.crear(peticion("POST", "/api/productos", { cookie, cuerpo: { slug: "Mal Slug" } }))).status).toBe(400);
    expect((await r.productos.crear(peticion("POST", "/api/productos", { cookie, cuerpo: "no es json" }))).status).toBe(400);
    expect((await r.concesiones.accion(peticion("POST", "/api/concesiones/x", { cookie, cuerpo: { accion: "revocar" } }), ctxId("no-uuid"))).status).toBe(404);
  });

  test("un POST de otro origen (CSRF) se rechaza", async () => {
    const cookie = await entrar("admin", "clave-admin-123");
    const res = await r.productos.crear(peticion("POST", "/api/productos", { cookie, cabeceras: { origin: "https://malo.test" }, cuerpo: { slug: "csrf-1", nombre: "CSRF", tipo: "html", origen: "https://z.test" } }));
    expect(res.status).toBe(403);
  });

  test("límite de ritmo del login: la 11.ª petición del minuto recibe 429", async () => {
    const ip = { "x-forwarded-for": "203.0.113.9" };
    let ultimo = 0;
    for (let i = 0; i < 11; i++) ultimo = (await r.login(peticion("POST", "/api/login", { cabeceras: ip, cuerpo: { usuario: "nadie", clave: "mala-clave-123" } }))).status;
    expect(ultimo).toBe(429);
  });

  test("un error inesperado responde 500 'interno' sin detalles y no filtra secretos al log", async () => {
    const roto = crearRutas(() => ({ ...ctx, deps: { ...e.d, db: new Proxy({}, { get() { throw new Error("falló postgres://u:CLAVE-SECRETA@host/db"); } }) as never } }));
    const res = await roto.login(peticion("POST", "/api/login", { cuerpo: { usuario: "a", clave: "b" }, cabeceras: { "x-forwarded-for": "198.51.100.1" } }));
    expect(res.status).toBe(500);
    const texto = await res.text();
    expect(JSON.parse(texto)).toMatchObject({ error: "interno" });
    expect(texto).not.toContain("postgres"); // el cliente no ve nada interno
    expect(lineas.join("\n")).toContain("error inesperado"); // pero queda en el log…
    expect(lineas.join("\n")).not.toContain("CLAVE-SECRETA"); // …sin la contraseña de la cadena de conexión
  });
});

describe("flujo completo por la API", () => {
  test("admin crea producto, vendedor y asignación; el vendedor emite; el PIN y el link salen una sola vez y no se loguean", async () => {
    const admin = await entrar("admin", "clave-admin-123");
    const p = await (await r.productos.crear(peticion("POST", "/api/productos", { cookie: admin, cuerpo: { slug: "api-prod", nombre: "Producto API", tipo: "html", origen: "https://p.test" } }))).json();
    const v = await (await r.vendedores.crear(peticion("POST", "/api/vendedores", { cookie: admin, cuerpo: { usuario: "vapi", nombre: "Vapi", clave: "clave-vapi-123" } }))).json();
    expect(JSON.stringify(v)).not.toMatch(/hash|clave/i);
    const a = await (await r.asignaciones.crear(peticion("POST", "/api/asignaciones", { cookie: admin, cuerpo: { producto_id: p.id, vendedor_id: v.id, cupo_total: 2 } }))).json();

    const cookieV = await entrar("vapi", "clave-vapi-123");
    lineas.length = 0;
    const emi = await r.concesiones.emitir(peticion("POST", "/api/concesiones", { cookie: cookieV, cuerpo: { asignacion_id: a.id, titular: { nombre: "Luis" } } }));
    expect(emi.status).toBe(201);
    const c = await emi.json();
    expect(c.enlace).toMatch(/\/a\/[A-Za-z0-9_-]{43}$/);
    expect(c.pin).toMatch(/^\d{6}$/);
    const token = c.enlace.split("/a/")[1];
    for (const l of lineas) { expect(l).not.toContain(token); expect(l).not.toContain(`"${c.pin}"`); }
    expect(lineas.some((l) => l.includes('"msg":"petición"') && l.includes('"id_peticion"'))).toBe(true);

    const lista = await (await r.concesiones.listar(peticion("GET", "/api/concesiones", { cookie: cookieV }))).json();
    expect(lista).toHaveLength(1);
    expect(JSON.stringify(lista)).not.toContain(c.pin);
    expect(JSON.stringify(lista)).not.toContain(token);
    expect(lista[0].titular).toBe("Luis");

    const asigs = await (await r.asignaciones.listar(peticion("GET", "/api/asignaciones", { cookie: cookieV }))).json();
    expect(asigs.map((x: { id: string }) => x.id)).toEqual([a.id]);

    const sus = await r.concesiones.accion(peticion("POST", "/x", { cookie: cookieV, cuerpo: { accion: "suspender" } }), ctxId(c.concesion_id));
    expect(sus.status).toBe(409); // todavía ACTIVANDO: transición inválida
    const rev = await r.concesiones.accion(peticion("POST", "/x", { cookie: cookieV, cuerpo: { accion: "revocar" } }), ctxId(c.concesion_id));
    expect(rev.status).toBe(403); // el vendedor no revoca
    const pin2 = await (await r.concesiones.accion(peticion("POST", "/x", { cookie: cookieV, cuerpo: { accion: "regenerar_pin" } }), ctxId(c.concesion_id))).json();
    expect(pin2.pin).toMatch(/^\d{6}$/);

    const aud = await (await r.auditoria(peticion("GET", "/api/auditoria", { cookie: admin }))).json();
    expect(aud.cadena.ok).toBe(true);
  });
});

describe("confirmación del validador (HMAC + anti-repetición)", () => {
  async function concesionActivando() {
    const p = await crearProducto(e.d, e.admin, { slug: `act-${Math.random().toString(36).slice(2, 7)}`, nombre: "Activable", tipo: "html", origen: "https://p.test" });
    const v = await crearVendedor(e.d, e.admin, { usuario: `va${Math.random().toString(36).slice(2, 7)}`, nombre: "VA", clave: "clave-vend-123" });
    const a = await asignarProducto(e.d, e.admin, { producto_id: p.id, vendedor_id: v.id, cupo_total: 1 });
    const { emitirConcesion } = await import("../src/casos-uso/index.ts");
    return (await emitirConcesion(e.d, { id: v.id, rol: "vendedor" }, { asignacion_id: a.id })).concesionId;
  }
  const firmada = (cuerpo: string, o: { secreto?: string; marca?: number } = {}) => {
    const marca = o.marca ?? Math.floor(e.d.reloj().getTime() / 1000);
    return peticion("POST", "/api/interno/activaciones", {
      cuerpo, cabeceras: { [CABECERAS_EVENTO.marcaTiempo]: String(marca), [CABECERAS_EVENTO.firma]: firmarEntrega(o.secreto ?? CONFIG_PRUEBA.eventosSecreto, marca, cuerpo) },
    });
  };

  test("firma válida: ACTIVANDO → ACTIVA (y repetirla es inofensivo)", async () => {
    const id = await concesionActivando();
    const cuerpo = JSON.stringify({ concesion_id: id, evento_idempotency_key: claveEmision(id) });
    const a = await r.activacion(firmada(cuerpo));
    expect(a.status).toBe(200);
    expect(await a.json()).toMatchObject({ estado: "ACTIVA" });
    expect((await r.activacion(firmada(cuerpo))).status).toBe(200);
  });
  test("firma inválida, cuerpo alterado o secreto ajeno: 401", async () => {
    const id = await concesionActivando();
    const cuerpo = JSON.stringify({ concesion_id: id, evento_idempotency_key: claveEmision(id) });
    expect((await r.activacion(firmada(cuerpo, { secreto: "x".repeat(40) }))).status).toBe(401);
    const alterada = new Request(BASE + "/x", { method: "POST", headers: firmada(cuerpo).headers, body: cuerpo.replace(id, crypto.randomUUID()) });
    expect((await r.activacion(alterada)).status).toBe(401);
    expect((await r.activacion(peticion("POST", "/x", { cuerpo }))).status).toBe(401); // sin cabeceras
  });
  test("repetición tardía (marca vieja aunque la firma sea correcta): 401", async () => {
    const id = await concesionActivando();
    const cuerpo = JSON.stringify({ concesion_id: id, evento_idempotency_key: claveEmision(id) });
    const vieja = Math.floor(e.d.reloj().getTime() / 1000) - 3600;
    expect((await r.activacion(firmada(cuerpo, { marca: vieja }))).status).toBe(401);
  });
});

describe("cron del outbox", () => {
  test("sin el secreto del cron: 401; con él: procesa", async () => {
    expect((await r.cronOutbox(peticion("POST", "/api/cron/outbox"))).status).toBe(401);
    expect((await r.cronOutbox(peticion("POST", "/api/cron/outbox", { cabeceras: { authorization: "Bearer incorrecto" } }))).status).toBe(401);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("ok", { status: 200 })));
    const ok = await r.cronOutbox(peticion("POST", "/api/cron/outbox", { cabeceras: { authorization: `Bearer ${"c".repeat(40)}` } }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ fallidos: 0 });
  });
});
