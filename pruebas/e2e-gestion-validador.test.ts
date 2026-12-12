import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { eq } from "drizzle-orm";
import { createLocalJWKSet, jwtVerify } from "jose";
import { crearLogger, crearMetricas } from "@plataforma/contratos";
import { crearBasePglite, type BasePrueba } from "../herramientas/base-prueba.ts";
// Esta prueba SÍ conoce a las dos piezas (está fuera de ambas): cablea gestion → outbox → validador y de vuelta.
import * as casosGestion from "../gestion/src/casos-uso/index.ts";
import type { Db as DbGestion } from "../gestion/src/datos/conexion.ts";
import * as esqGestion from "../gestion/src/datos/esquema.ts";
import { procesarOutbox } from "../gestion/src/publicador/worker.ts";
import { generadorSeguro } from "../gestion/src/seguridad/aleatorio.ts";
import { crearRutas } from "../gestion/src/web/rutas.ts";
import { crearLimitadorGestion } from "../gestion/src/web/limitador.ts";
import * as casosValidador from "../validador/src/casos-uso/index.ts";
import type { Db as DbValidador } from "../validador/src/datos/conexion.ts";
import * as esqValidador from "../validador/src/datos/esquema.ts";
import { crearApp } from "../validador/src/web/app.ts";
import { crearLimitadorValidador } from "../validador/src/web/limitador.ts";

const SECRETO_EVENTOS = "e".repeat(40), SECRETO_PIN = "p".repeat(40);
const reloj = { ahora: new Date("2026-11-15T12:00:00Z") };
let base: BasePrueba; // base de gestion
let baseV: BasePrueba; // base del validador (separada: así será al separar los Neon)
let gestion: casosGestion.Deps;
let validador: casosValidador.Deps;
let app: ReturnType<typeof crearApp>;
let admin: { id: string; rol: "administrador" };
const apagarGestion = { activo: false };

beforeAll(async () => {
  base = await crearBasePglite();
  baseV = await crearBasePglite();
  gestion = {
    db: base.drizzle(esqGestion) as DbGestion, reloj: () => reloj.ahora, gen: generadorSeguro, costoClave: 2 ** 14,
    config: { claveDatos: Buffer.alloc(32, 1), claveIndice: Buffer.alloc(32, 2), sesionSecreto: "s".repeat(40), eventosSecreto: SECRETO_EVENTOS, pinSecreto: SECRETO_PIN, validadorUrl: "http://127.0.0.1:3001", validadorUrlPublica: "https://acceso.test" },
  };
  const rutasGestion = crearRutas(() => ({ deps: gestion, log: crearLogger({}, () => undefined), limitador: crearLimitadorGestion(gestion.db, SECRETO_PIN), cronSecreto: null, cookieSegura: false, metricas: crearMetricas("gestion") }));
  validador = {
    db: baseV.drizzle(esqValidador) as DbValidador, reloj: () => reloj.ahora,
    config: { claveMaestra: Buffer.alloc(32, 5), pinSecreto: SECRETO_PIN, eventosSecreto: SECRETO_EVENTOS, issuer: "https://acceso.test", gestionUrl: "https://gestion.test" },
    // La confirmación del validador llega a la ruta REAL de gestion (o falla si gestion está "apagado").
    enviar: async (url, init) => {
      if (apagarGestion.activo) throw new Error("ECONNREFUSED");
      const r = await rutasGestion.activacion(new Request(url, { method: "POST", headers: init.headers, body: init.body }));
      return { status: r.status };
    },
  };
  app = crearApp(() => ({ deps: validador, log: crearLogger({}, () => undefined), limitador: crearLimitadorValidador(validador.db, SECRETO_PIN), metricas: crearMetricas("validador"), metricasToken: null }));
  const a = await casosGestion.crearAdministrador(gestion, { usuario: "admin", nombre: "Admin", clave: "clave-admin-123" });
  admin = { id: a.id, rol: "administrador" };
});
afterAll(async () => { await base.cerrar(); await baseV.cerrar(); });

/** El worker REAL de gestion entrega al validador REAL (HMAC, idempotencia, orden). */
const entregar = () => procesarOutbox({
  db: gestion.db, validadorUrl: gestion.config.validadorUrl, eventosSecreto: SECRETO_EVENTOS, reloj: gestion.reloj, azar: () => 0.9999999,
  enviar: async (url, init) => {
    expect(new URL(url).origin).toBe("http://127.0.0.1:3001");
    const r = await app.request(new URL(url).pathname, { method: "POST", headers: init.headers, body: init.body });
    return { status: r.status };
  },
});
const entrar = (token: string, pin: string, ip: string) =>
  app.request(`/a/${token}`, { method: "POST", body: new URLSearchParams({ pin }), headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": ip } });
const jwtDe = (html: string) => /name="access_token" value="([^"]+)"/.exec(html)?.[1] ?? null;
const estadoConcesion = async (id: string) => (await gestion.db.select().from(esqGestion.concesiones).where(eq(esqGestion.concesiones.id, id)))[0]!.estado;

async function escenario(slug: string) {
  const p = await casosGestion.crearProducto(gestion, admin, { slug, nombre: slug, tipo: "curso", origen: `https://${slug}.test/entrar`, vigencia: { tipo: "vitalicia" } });
  const v = await casosGestion.crearVendedor(gestion, admin, { usuario: `v-${slug}`, nombre: "Vendedor", clave: "clave-vend-123" });
  const a = await casosGestion.asignarProducto(gestion, admin, { producto_id: p.id, vendedor_id: v.id, cupo_total: 20 });
  // La API key la entrega gestion al registrar el producto; al validador llega (solo su hash) por el outbox.
  return { vendedor: { id: v.id, rol: "vendedor" as const }, asignacion: a, apiKey: p.apiKey };
}
const validar = async (jwt: string, apiKey: string) =>
  (await app.request("/v1/validar", { method: "POST", body: JSON.stringify({ token: jwt }), headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" } })).json();

describe("gestion → outbox → validador → cliente → producto", () => {
  test("flujo completo: emitir, entregar, activar, entrar con link+PIN y validar", async () => {
    const s = await escenario("microcurso");
    const emi = await casosGestion.emitirConcesion(gestion, s.vendedor, { asignacion_id: s.asignacion.id });
    expect(emi.enlace).toMatch(/^https:\/\/acceso\.test\/a\/[A-Za-z0-9_-]{43}$/);
    expect(await estadoConcesion(emi.concesionId)).toBe("ACTIVANDO");

    const r = await entregar();
    expect(r).toMatchObject({ entregados: 2, fallidos: 0 }); // la API key del producto + la credencial
    expect(await estadoConcesion(emi.concesionId)).toBe("ACTIVA"); // el validador confirmó a gestion

    const token = emi.enlace.split("/a/")[1]!;
    const res = await entrar(token, emi.pin, "10.1.0.1");
    expect(res.status).toBe(200);
    const jwt = jwtDe(await res.text())!;
    const { payload } = await jwtVerify(jwt, createLocalJWKSet(await casosValidador.jwks(validador)), { issuer: "https://acceso.test", audience: "microcurso", typ: "at+jwt", algorithms: ["EdDSA"], currentDate: reloj.ahora });
    expect(payload.sub).toBe(emi.concesionId);
    expect(await validar(jwt, s.apiKey)).toMatchObject({ valido: true, sub: emi.concesionId });
  });

  test("suspender y revocar en gestion llegan al validador; el vendedor suspende lo suyo", async () => {
    const s = await escenario("curso-2");
    const emi = await casosGestion.emitirConcesion(gestion, s.vendedor, { asignacion_id: s.asignacion.id });
    await entregar();
    const token = emi.enlace.split("/a/")[1]!;
    const jwt = jwtDe(await (await entrar(token, emi.pin, "10.1.0.2")).text())!;

    await casosGestion.cambiarEstadoConcesion(gestion, s.vendedor, emi.concesionId, "suspender", "mora");
    await entregar();
    expect(await validar(jwt, s.apiKey)).toEqual({ valido: false, motivo: "suspendido" });
    expect((await entrar(token, emi.pin, "10.1.0.3")).status).toBe(403);

    await casosGestion.cambiarEstadoConcesion(gestion, admin, emi.concesionId, "reactivar");
    await entregar();
    expect(await validar(jwt, s.apiKey)).toMatchObject({ valido: true });

    await casosGestion.cambiarEstadoConcesion(gestion, admin, emi.concesionId, "revocar");
    await entregar();
    expect(await validar(jwt, s.apiKey)).toEqual({ valido: false, motivo: "revocado" });
  });

  test("regenerar el PIN en gestion: el viejo deja de servir y el nuevo entra", async () => {
    const s = await escenario("curso-3");
    const emi = await casosGestion.emitirConcesion(gestion, s.vendedor, { asignacion_id: s.asignacion.id });
    await entregar();
    const token = emi.enlace.split("/a/")[1]!;
    const nuevo = await casosGestion.regenerarPin(gestion, s.vendedor, emi.concesionId);
    await entregar();
    expect((await entrar(token, emi.pin === nuevo.pin ? "000000" : emi.pin, "10.1.0.4")).status).toBe(401);
    expect((await entrar(token, nuevo.pin, "10.1.0.5")).status).toBe(200);
  });

  test("retirar la asignación en gestion NO afecta al cliente ya emitido (decisión 1)", async () => {
    const s = await escenario("curso-4");
    const emi = await casosGestion.emitirConcesion(gestion, s.vendedor, { asignacion_id: s.asignacion.id });
    await entregar();
    await casosGestion.retirarAsignacion(gestion, admin, s.asignacion.id);
    const r = await entregar();
    expect(r.entregados).toBe(0); // no hay ningún evento nuevo para el validador (la API key ya se entregó antes)
    expect((await entrar(emi.enlace.split("/a/")[1]!, emi.pin, "10.1.0.6")).status).toBe(200);
  });
});

describe("resiliencia: gestion apagado", () => {
  test("con gestion apagado el cliente YA activado entra igual, y el validador sigue firmando y validando", async () => {
    const s = await escenario("curso-5");
    const emi = await casosGestion.emitirConcesion(gestion, s.vendedor, { asignacion_id: s.asignacion.id });
    await entregar();
    apagarGestion.activo = true; // ni panel ni confirmaciones
    try {
      const res = await entrar(emi.enlace.split("/a/")[1]!, emi.pin, "10.1.0.7");
      expect(res.status).toBe(200);
      const jwt = jwtDe(await res.text())!;
      expect((await validar(jwt, s.apiKey)).valido).toBe(true);
      expect((await app.request("/.well-known/jwks.json")).status).toBe(200);
    } finally { apagarGestion.activo = false; }
  });

  test("si la confirmación falla, la concesión queda ACTIVANDO, el cliente entra, y el reintento del outbox la activa", async () => {
    const s = await escenario("curso-6");
    const emi = await casosGestion.emitirConcesion(gestion, s.vendedor, { asignacion_id: s.asignacion.id });
    apagarGestion.activo = true;
    const r1 = await entregar();
    expect(r1.fallidos).toBe(1); // el validador respondió 503: gestion reintentará
    expect(await estadoConcesion(emi.concesionId)).toBe("ACTIVANDO");
    expect((await entrar(emi.enlace.split("/a/")[1]!, emi.pin, "10.1.0.8")).status).toBe(200); // el cliente ya puede entrar

    apagarGestion.activo = false;
    reloj.ahora = new Date(reloj.ahora.getTime() + 3600_000); // pasa el backoff
    expect((await entregar()).entregados).toBe(1);
    expect(await estadoConcesion(emi.concesionId)).toBe("ACTIVA");
  });

  test("un evento repetido por gestion (reintento tras timeout) no duplica nada en el validador", async () => {
    const s = await escenario("curso-7");
    const emi = await casosGestion.emitirConcesion(gestion, s.vendedor, { asignacion_id: s.asignacion.id });
    await entregar();
    await base.exec(`UPDATE gestion.outbox SET entregado_en = NULL, proximo_intento = now() - interval '1 hour' WHERE concesion_id = '${emi.concesionId}'`);
    reloj.ahora = new Date(reloj.ahora.getTime() + 1000);
    await entregar(); // reenvío del mismo evento
    const creds = await validador.db.select().from(esqValidador.credenciales).where(eq(esqValidador.credenciales.concesionId, emi.concesionId));
    expect(creds).toHaveLength(1);
  });
});

describe("registro de un producto: la llave única", () => {
  test("al registrar el producto gestion entrega su API key UNA vez; al validador solo llega el hash y ya puede validar", async () => {
    const p = await casosGestion.crearProducto(gestion, admin, { slug: "producto-nuevo", nombre: "Producto nuevo", tipo: "curso", origen: "https://nuevo.test/entrar" });
    expect(p.apiKey).toMatch(/^pak_[A-Za-z0-9_-]{43}$/);
    const volcado = JSON.stringify([await gestion.db.select().from(esqGestion.outbox), await gestion.db.select().from(esqGestion.auditoria), await gestion.db.select().from(esqGestion.productos)]);
    expect(volcado).not.toContain(p.apiKey); // ni en el outbox, ni en la auditoría, ni en el producto
    const antes = await app.request("/v1/validar", { method: "POST", body: JSON.stringify({ token: "x".repeat(40) }), headers: { authorization: `Bearer ${p.apiKey}`, "content-type": "application/json" } });
    expect(antes.status).toBe(401); // todavía no llegó el evento
    await entregar();
    const despues = await app.request("/v1/validar", { method: "POST", body: JSON.stringify({ token: "x".repeat(40) }), headers: { authorization: `Bearer ${p.apiKey}`, "content-type": "application/json" } });
    expect(despues.status).toBe(200); // la llave es válida (el token no, pero ya se autentica)
    expect(await despues.json()).toEqual({ valido: false, motivo: "invalido" });
  });

  test("regenerar la llave revoca la anterior en el validador; solo el administrador puede", async () => {
    const p = await casosGestion.crearProducto(gestion, admin, { slug: "rotable", nombre: "Rotable", tipo: "curso", origen: "https://rot.test/entrar" });
    await entregar();
    const nueva = await casosGestion.regenerarApiKey(gestion, admin, p.id);
    await entregar();
    const llamar = (k: string) => app.request("/v1/validar", { method: "POST", body: JSON.stringify({ token: "x".repeat(40) }), headers: { authorization: `Bearer ${k}`, "content-type": "application/json" } });
    expect((await llamar(p.apiKey)).status).toBe(401); // la vieja ya no sirve
    expect((await llamar(nueva.apiKey)).status).toBe(200);
    const vendedor = await casosGestion.crearVendedor(gestion, admin, { usuario: "vrot", nombre: "Vrot", clave: "clave-vend-123" });
    await expect(casosGestion.regenerarApiKey(gestion, { id: vendedor.id, rol: "vendedor" }, p.id)).rejects.toMatchObject({ codigo: "sin_permiso" });
  });
});
