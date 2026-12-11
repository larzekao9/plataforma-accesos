import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { eq } from "drizzle-orm";
import { revocarApiKeys } from "../src/casos-uso/index.ts";
import { apiKeysProducto } from "../src/datos/esquema.ts";
import { crearEntorno, crearKey, darDeAlta, entrega, eventoCambio, pinPost, tokenDePagina, validar, type Entorno } from "./ayudas.ts";

let e: Entorno;
beforeAll(async () => { e = await crearEntorno(); });
afterAll(async () => { await e.cerrar(); });

async function entrarYObtenerToken(slug = "microcurso", ttl = 900) {
  const c = await darDeAlta(e, { slug, ttl });
  const jwt = tokenDePagina(await (await pinPost(e, c.token, c.pin)).text())!;
  return { c, jwt };
}

describe("POST /v1/validar", () => {
  test("con la API key del producto: token vigente → válido, con sub, aud, exp y versión de sesión", async () => {
    const key = await crearKey(e, "microcurso");
    const { c, jwt } = await entrarYObtenerToken();
    const r = await validar(e, jwt, key);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ valido: true, sub: c.concesionId, aud: "microcurso", version_sesion: 1 });
  });

  test("sin API key, mal formada, desconocida o revocada: 401", async () => {
    const key = await crearKey(e, "microcurso");
    const { jwt } = await entrarYObtenerToken();
    expect((await validar(e, jwt, null)).status).toBe(401);
    expect((await validar(e, jwt, "pak_corta")).status).toBe(401);
    expect((await validar(e, jwt, "pak_" + "A".repeat(43))).status).toBe(401);
    expect((await validar(e, jwt, key)).status).toBe(200);
    await revocarApiKeys(e.d, "microcurso");
    expect((await validar(e, jwt, key)).status).toBe(401);
  });

  test("ultimo_uso se actualiza como máximo una vez cada cinco minutos", async () => {
    const key = await crearKey(e, "ultimo-uso");
    const fila = (await e.db.select().from(apiKeysProducto).where(eq(apiKeysProducto.productoSlug, "ultimo-uso")))[0]!;
    expect(fila.ultimoUso).toBeNull();

    const { jwt } = await entrarYObtenerToken("ultimo-uso");
    expect((await validar(e, jwt, key)).status).toBe(200);
    const primera = (await e.db.select().from(apiKeysProducto).where(eq(apiKeysProducto.id, fila.id)))[0]!.ultimoUso;
    expect(primera).toEqual(e.reloj.ahora);

    e.reloj.ahora = new Date(e.reloj.ahora.getTime() + 60_000);
    expect((await validar(e, jwt, key)).status).toBe(200);
    const intermedia = (await e.db.select().from(apiKeysProducto).where(eq(apiKeysProducto.id, fila.id)))[0]!.ultimoUso;
    expect(intermedia).toEqual(primera);

    e.reloj.ahora = new Date(e.reloj.ahora.getTime() + 4 * 60_000 + 1);
    expect((await validar(e, jwt, key)).status).toBe(200);
    const siguiente = (await e.db.select().from(apiKeysProducto).where(eq(apiKeysProducto.id, fila.id)))[0]!.ultimoUso;
    expect(siguiente).toEqual(e.reloj.ahora);
  });

  test("en la base solo queda el HASH de la API key", async () => {
    const key = await crearKey(e, "hash-solo");
    const filas = await e.db.select().from(apiKeysProducto).where(eq(apiKeysProducto.productoSlug, "hash-solo"));
    expect(JSON.stringify(filas)).not.toContain(key);
    expect(filas[0]!.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  test("un token de OTRO producto es rechazado (aud distinto al de la API key)", async () => {
    const keyA = await crearKey(e, "producto-a");
    const { jwt: tokenB } = await entrarYObtenerToken("producto-b");
    const r = await validar(e, tokenB, keyA);
    expect(await r.json()).toEqual({ valido: false, motivo: "invalido" });
  });

  test("token vencido: motivo 'vencido'; token alterado o basura: 'invalido'", async () => {
    const key = await crearKey(e, "microcurso");
    const { jwt } = await entrarYObtenerToken("microcurso", 60);
    expect((await (await validar(e, jwt, key)).json()).valido).toBe(true);
    e.reloj.ahora = new Date(e.reloj.ahora.getTime() + 61_000);
    expect(await (await validar(e, jwt, key)).json()).toEqual({ valido: false, motivo: "vencido" });
    expect(await (await validar(e, jwt.slice(0, -4) + "AAAA", key)).json()).toEqual({ valido: false, motivo: "invalido" });
    expect(await (await validar(e, "esto-no-es-un-jwt-pero-es-largo", key)).json()).toEqual({ valido: false, motivo: "invalido" });
  });

  test("alg none o typ incorrecto: rechazados", async () => {
    const key = await crearKey(e, "microcurso");
    const { jwt } = await entrarYObtenerToken();
    const [, p] = jwt.split(".");
    const none = `${Buffer.from('{"alg":"none","typ":"at+jwt"}').toString("base64url")}.${p}.`;
    expect((await (await validar(e, none, key)).json()).valido).toBe(false);
    const typMalo = `${Buffer.from(JSON.stringify({ alg: "EdDSA", typ: "JWT", kid: "x" })).toString("base64url")}.${p}.${jwt.split(".")[2]}`;
    expect((await (await validar(e, typMalo, key)).json()).valido).toBe(false);
  });

  test("suspender o revocar se nota AL INSTANTE en /v1/validar (aunque el token no haya vencido) y reactivar lo devuelve", async () => {
    const key = await crearKey(e, "microcurso");
    const { c, jwt } = await entrarYObtenerToken();
    await entrega(e, eventoCambio(e, "concesion.suspendida", c.concesionId));
    expect(await (await validar(e, jwt, key)).json()).toEqual({ valido: false, motivo: "suspendido" });
    await entrega(e, eventoCambio(e, "concesion.reactivada", c.concesionId));
    expect(await (await validar(e, jwt, key)).json()).toMatchObject({ valido: true, version_sesion: 2 }); // la versión subió al suspender
    await entrega(e, eventoCambio(e, "concesion.revocada", c.concesionId));
    expect(await (await validar(e, jwt, key)).json()).toEqual({ valido: false, motivo: "revocado" });
  });

  test("suspendida o revocada: el portal deja de emitir tokens NUEVOS", async () => {
    const c = await darDeAlta(e);
    await entrega(e, eventoCambio(e, "concesion.suspendida", c.concesionId));
    expect(tokenDePagina(await (await pinPost(e, c.token, c.pin)).text())).toBeNull();
  });

  test("cuerpo inválido: 400", async () => {
    const key = await crearKey(e, "microcurso");
    const r = await e.app.request("/v1/validar", { method: "POST", body: "{}", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" } });
    expect(r.status).toBe(400);
  });
});

describe("JWKS y salud", () => {
  test("/.well-known/jwks.json: público, cacheable y sin material privado", async () => {
    const r = await e.app.request("/.well-known/jwks.json");
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toContain("max-age=300");
    const j = await r.json();
    expect(j.keys.length).toBeGreaterThan(0);
    expect(JSON.stringify(j)).not.toMatch(/"d"\s*:/);
    expect((await e.app.request("/salud")).status).toBe(200);
    expect((await e.app.request("/no-existe")).status).toBe(404);
  });
});

describe("aislado: el cliente entra con gestion apagado", () => {
  test("gestion no responde: el alta queda pendiente de confirmar pero el cliente entra y el producto valida", async () => {
    e.gestion.responde = "red";
    const key = await crearKey(e, "microcurso");
    const { evento, cred: c } = (await import("./ayudas.ts")).eventoEmitida(e);
    expect((await entrega(e, evento)).status).toBe(503); // gestion no confirma → se reintentará
    const r = await pinPost(e, c.token, c.pin);
    expect(r.status).toBe(200); // pero el cliente YA entra
    const jwt = tokenDePagina(await r.text())!;
    expect((await (await validar(e, jwt, key)).json()).valido).toBe(true);
    expect((await e.app.request("/.well-known/jwks.json")).status).toBe(200);
    e.gestion.responde = 200;
  });
});

describe("errores unificados", () => {
  test("un fallo interno responde 500 'interno' con id de petición y sin detalles", async () => {
    const { crearApp } = await import("../src/web/app.ts");
    const roto = crearApp(() => ({ ...e.ctx, deps: { ...e.d, db: new Proxy({}, { get() { throw new Error("falló esquema://u:CLAVE-SECRETA@host"); } }) as never } }));
    const r = await roto.request("/.well-known/jwks.json");
    expect(r.status).toBe(500);
    const j = await r.json();
    expect(j).toMatchObject({ error: "interno" });
    expect(JSON.stringify(j)).not.toContain("esquema");
    expect(j.id_peticion).toBe(r.headers.get("x-request-id"));
  });
});

const renovar = (token: string, apiKey: string | null) =>
  e.app.request("/v1/renovar", { method: "POST", body: JSON.stringify({ token }), headers: { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) } });

describe("POST /v1/renovar", () => {
  test("token vigente → token nuevo (otro jti, exp renovado, mismo sub) que también valida", async () => {
    const key = await crearKey(e, "microcurso");
    const { c, jwt } = await entrarYObtenerToken("microcurso", 600);
    e.reloj.ahora = new Date(e.reloj.ahora.getTime() + 400_000); // pasó 2/3 de la vida
    const r = await (await renovar(jwt, key)).json();
    expect(r).toMatchObject({ renovado: true, version_sesion: 1 });
    expect(r.token).not.toBe(jwt);
    expect(r.exp - Math.floor(e.reloj.ahora.getTime() / 1000)).toBe(600);
    expect(await (await validar(e, r.token, key)).json()).toMatchObject({ valido: true, sub: c.concesionId });
  });

  test("sin API key: 401; token de otro producto, vencido o basura: no se renueva", async () => {
    const key = await crearKey(e, "microcurso");
    const keyB = await crearKey(e, "otro");
    const { jwt } = await entrarYObtenerToken("microcurso", 60);
    expect((await renovar(jwt, null)).status).toBe(401);
    expect(await (await renovar(jwt, keyB)).json()).toEqual({ renovado: false, motivo: "invalido" });
    expect(await (await renovar("basura-basura-basura-basura", key)).json()).toEqual({ renovado: false, motivo: "invalido" });
    e.reloj.ahora = new Date(e.reloj.ahora.getTime() + 61_000);
    expect(await (await renovar(jwt, key)).json()).toEqual({ renovado: false, motivo: "vencido" }); // vencido: hay que volver a entrar con el PIN
  });

  test("suspendida o revocada: NO se renueva (así se nota la suspensión en los productos que verifican offline)", async () => {
    const key = await crearKey(e, "microcurso");
    const { c, jwt } = await entrarYObtenerToken();
    await entrega(e, eventoCambio(e, "concesion.suspendida", c.concesionId));
    expect(await (await renovar(jwt, key)).json()).toEqual({ renovado: false, motivo: "suspendido" });
    await entrega(e, eventoCambio(e, "concesion.revocada", c.concesionId));
    expect(await (await renovar(jwt, key)).json()).toEqual({ renovado: false, motivo: "revocado" });
  });

  test("cuerpo inválido: 400", async () => {
    const key = await crearKey(e, "microcurso");
    expect((await e.app.request("/v1/renovar", { method: "POST", body: "{}", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" } })).status).toBe(400);
  });
});

describe("métricas y retiro de emergencia", () => {
  const metricas = (token?: string) => e.app.request("/metrics", { headers: token ? { authorization: `Bearer ${token}` } : {} });

  test("/metrics no existe sin el token y, con él, expone contadores SIN datos sensibles (ruta como patrón)", async () => {
    expect((await metricas()).status).toBe(404);
    expect((await metricas("incorrecto")).status).toBe(404);
    const c = await darDeAlta(e, { pin: "424242" });
    await pinPost(e, c.token, "000000");
    await pinPost(e, c.token, "424242");
    const r = await metricas("m".repeat(40));
    expect(r.status).toBe(200);
    const t = await r.text();
    expect(t).toContain('validador_pin_resultados_total{resultado="incorrecto"}');
    expect(t).toContain('validador_pin_resultados_total{resultado="ok"}');
    expect(t).toContain('ruta="/a/:token"');
    expect(t).toMatch(/validador_peticion_segundos_bucket\{.*le="\+Inf"\}/);
    expect(t).toMatch(/validador_credenciales_activa \d+/);
    for (const secreto of [c.token, "424242", c.concesionId]) expect(t).not.toContain(secreto);
  });

  test("retirar una clave en EMERGENCIA: sale del JWKS al instante y los tokens que firmó dejan de verificar", async () => {
    const { retirarClaveYa, claveActiva, jwks } = await import("../src/casos-uso/index.ts");
    const key = await crearKey(e, "microcurso");
    const { jwt } = await entrarYObtenerToken();
    expect((await (await validar(e, jwt, key)).json()).valido).toBe(true);
    const comprometida = (await claveActiva(e.d)).kid;
    const r = await retirarClaveYa(e.d, comprometida);
    expect(r).toMatchObject({ existia: true });
    expect(r.nuevaActiva).not.toBe(comprometida);
    expect((await jwks(e.d)).keys.map((k) => k.kid)).not.toContain(comprometida);
    expect(await (await validar(e, jwt, key)).json()).toEqual({ valido: false, motivo: "invalido" });
    expect((await retirarClaveYa(e.d, "no-existe")).existia).toBe(false);
    // los clientes vuelven a entrar con su PIN y reciben tokens de la clave nueva
    const otra = await entrarYObtenerToken();
    expect((await (await validar(e, otra.jwt, key)).json()).valido).toBe(true);
  });
});
