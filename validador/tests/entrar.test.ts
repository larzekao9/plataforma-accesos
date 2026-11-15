import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { eq } from "drizzle-orm";
import { createLocalJWKSet, jwtVerify } from "jose";
import { jwks } from "../src/casos-uso/index.ts";
import { credenciales } from "../src/datos/esquema.ts";
import { CONFIG, crearEntorno, crearKey, darDeAlta, entrega, eventoCambio, validar, type Entorno } from "./ayudas.ts";

// POST /v1/entrar: el PIN se pide DENTRO del producto, pero la verificación sigue siendo del validador.
let e: Entorno;
let key: string;
beforeAll(async () => { e = await crearEntorno(); key = await crearKey(e, "microcurso"); });
afterAll(async () => { await e.cerrar(); });
const avanzar = (s: number) => { e.reloj.ahora = new Date(e.reloj.ahora.getTime() + s * 1000); };
let n = 0;
const entrar = (enlace: string, pin: string, o: { llave?: string | null; ip?: string; cuerpo?: unknown } = {}) =>
  e.app.request("/v1/entrar", {
    method: "POST", body: JSON.stringify(o.cuerpo ?? { enlace, pin, ip: o.ip ?? `10.2.0.${++n}` }),
    headers: { "content-type": "application/json", ...(o.llave === null ? {} : { authorization: `Bearer ${o.llave ?? key}` }) },
  });
const cred = async (id: string) => (await e.db.select().from(credenciales).where(eq(credenciales.concesionId, id)))[0]!;

describe("POST /v1/entrar", () => {
  test("sin API key, con una mal formada o desconocida: 401", async () => {
    const c = await darDeAlta(e);
    expect((await entrar(c.token, c.pin, { llave: null })).status).toBe(401);
    expect((await entrar(c.token, c.pin, { llave: "pak_corta" })).status).toBe(401);
    expect((await entrar(c.token, c.pin, { llave: "pak_" + "A".repeat(43) })).status).toBe(401);
  });

  test("PIN correcto: entrega un JWT válido para ESE producto (se verifica con el JWKS y /v1/validar)", async () => {
    const c = await darDeAlta(e, { ttl: 600 });
    const r = await (await entrar(c.token, c.pin)).json();
    expect(r).toMatchObject({ ok: true });
    const { payload } = await jwtVerify(r.token, createLocalJWKSet(await jwks(e.d)), { issuer: CONFIG.issuer, audience: "microcurso", typ: "at+jwt", algorithms: ["EdDSA"], currentDate: e.reloj.ahora });
    expect(payload.sub).toBe(c.concesionId);
    expect(r.exp).toBe(payload.exp);
    expect((await (await validar(e, r.token, key)).json()).valido).toBe(true);
  });

  test("PIN malo y enlace inexistente responden IGUAL (credenciales)", async () => {
    const c = await darDeAlta(e);
    const malo = await (await entrar(c.token, "000000")).json();
    const falso = await (await entrar("B".repeat(43), "000000")).json();
    expect(malo).toEqual({ ok: false, error: "credenciales" });
    expect(falso).toEqual(malo);
  });

  test("bloqueo progresivo CENTRALIZADO: 3 fallos bloquean (aun con el PIN bueno); luego se levanta", async () => {
    const c = await darDeAlta(e);
    expect((await (await entrar(c.token, "000001")).json()).error).toBe("credenciales");
    expect((await (await entrar(c.token, "000002")).json()).error).toBe("credenciales");
    expect(await (await entrar(c.token, "000003")).json()).toEqual({ ok: false, error: "bloqueado", minutos: 1 });
    expect((await (await entrar(c.token, c.pin)).json())).toMatchObject({ ok: false, error: "bloqueado" });
    avanzar(61);
    expect((await (await entrar(c.token, c.pin)).json()).ok).toBe(true);
  });

  test("el bloqueo es el MISMO que el del portal: fallos por /v1/entrar bloquean también el portal de la plataforma", async () => {
    const c = await darDeAlta(e);
    for (let i = 0; i < 3; i++) await entrar(c.token, "999999");
    const portal = await e.app.request(`/a/${c.token}`, { method: "POST", body: new URLSearchParams({ pin: c.pin }), headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": "10.5.5.5" } });
    expect(portal.status).toBe(429);
  });

  test("un producto NO puede canjear ni bloquear los enlaces de OTRO producto", async () => {
    const ajena = await darDeAlta(e, { slug: "otro-curso" });
    expect(await (await entrar(ajena.token, ajena.pin)).json()).toEqual({ ok: false, error: "credenciales" }); // PIN correcto, pero no es de su producto
    for (let i = 0; i < 6; i++) await entrar(ajena.token, "000000");
    expect((await cred(ajena.concesionId)).pinFallosSeguidos).toBe(0); // y no le suma fallos a la credencial ajena
  });

  test("suspendida, revocada o vencida: solo se revela tras acertar el PIN", async () => {
    const s = await darDeAlta(e);
    await entrega(e, eventoCambio(e, "concesion.suspendida", s.concesionId));
    expect(await (await entrar(s.token, "000000")).json()).toEqual({ ok: false, error: "credenciales" }); // PIN malo: no revela el estado
    expect(await (await entrar(s.token, s.pin)).json()).toEqual({ ok: false, error: "suspendido" });
    const r = await darDeAlta(e);
    await entrega(e, eventoCambio(e, "concesion.revocada", r.concesionId));
    expect(await (await entrar(r.token, r.pin)).json()).toEqual({ ok: false, error: "revocado" });
    const v = await darDeAlta(e, { vence: new Date(e.reloj.ahora.getTime() + 60_000).toISOString() });
    avanzar(61);
    expect(await (await entrar(v.token, v.pin)).json()).toEqual({ ok: false, error: "vencido" });
  });

  test("cuerpo inválido (PIN o enlace con formato malo): 400", async () => {
    for (const cuerpo of [{ enlace: "x", pin: "123456" }, { enlace: "A".repeat(43), pin: "12" }, {}, "nada"]) expect((await entrar("", "", { cuerpo })).status).toBe(400);
  });

  test("límite por IP real del cliente (la que reenvía el producto): la 11.ª en un minuto se frena", async () => {
    let ultimo: { ok: boolean; error?: string } = { ok: true };
    for (let i = 0; i < 11; i++) ultimo = await (await entrar("C".repeat(43), "111111", { ip: "198.51.100.200" })).json();
    expect(ultimo).toMatchObject({ ok: false, error: "bloqueado" });
    expect((await (await entrar("C".repeat(43), "111111", { ip: "198.51.100.201" })).json()).error).toBe("credenciales"); // otra IP no se ve afectada
  });

  test("ni el enlace ni el PIN llegan a los logs", async () => {
    e.lineas.length = 0;
    const c = await darDeAlta(e, { pin: "314159" });
    await entrar(c.token, "314159");
    const log = e.lineas.join("\n");
    expect(log).toContain("/v1/entrar");
    for (const secreto of [c.token, "314159"]) expect(log).not.toContain(secreto);
  });
});
