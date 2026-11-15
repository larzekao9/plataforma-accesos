import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify } from "jose";
import { eq } from "drizzle-orm";
import { hashPin } from "@plataforma/contratos";
import { jwks } from "../src/casos-uso/index.ts";
import { credenciales } from "../src/datos/esquema.ts";
import { CONFIG, crearEntorno, darDeAlta, entrega, eventoCambio, pinPost, tokenDePagina, type Entorno } from "./ayudas.ts";

let e: Entorno;
beforeAll(async () => { e = await crearEntorno(); });
afterAll(async () => { await e.cerrar(); });
const cred = async (id: string) => (await e.db.select().from(credenciales).where(eq(credenciales.concesionId, id)))[0]!;
const avanzar = (s: number) => { e.reloj.ahora = new Date(e.reloj.ahora.getTime() + s * 1000); };

describe("portal del cliente: /a/<token>", () => {
  test("GET muestra el formulario de PIN, sin revelar si el enlace existe", async () => {
    const c = await darDeAlta(e);
    const r = await e.app.request(`/a/${c.token}`);
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain('name="pin"');
    // un enlace bien formado pero inexistente se ve IGUAL
    const falso = await e.app.request(`/a/${"A".repeat(43)}`);
    expect(falso.status).toBe(200);
    expect(await falso.text()).toBe(html.replace(c.token, "A".repeat(43)));
    expect((await e.app.request("/a/corto")).status).toBe(404);
  });

  test("PIN correcto: entrega un JWT válido al producto con POST (el token no va en la URL)", async () => {
    const c = await darDeAlta(e, { ttl: 600, origen: "https://microcurso.test/entrar" });
    const r = await pinPost(e, c.token, c.pin);
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain('method="post" action="https://microcurso.test/entrar"');
    expect(r.headers.get("content-security-policy")).toContain("form-action https://microcurso.test");
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    const jwt = tokenDePagina(html)!;
    const { payload, protectedHeader } = await jwtVerify(jwt, createLocalJWKSet(await jwks(e.d)), {
      issuer: CONFIG.issuer, audience: "microcurso", algorithms: ["EdDSA"], typ: "at+jwt", currentDate: e.reloj.ahora,
    });
    expect(protectedHeader.kid).toBe(decodeProtectedHeader(jwt).kid);
    expect(payload.sub).toBe(c.concesionId);
    expect(payload.exp! - payload.iat!).toBe(600); // ttl del producto
    expect(payload.jti).toBeTruthy();
  });

  test("PIN incorrecto: 401 con el mismo mensaje que un enlace inexistente", async () => {
    const c = await darDeAlta(e);
    const mal = await pinPost(e, c.token, "000000");
    const inexistente = await pinPost(e, "B".repeat(43), "000000");
    expect(mal.status).toBe(401);
    expect(inexistente.status).toBe(401);
    expect((await mal.text()).replace(c.token, "X")).toBe((await inexistente.text()).replace("B".repeat(43), "X"));
  });

  test("PIN con formato inválido: 400 y NO cuenta como intento", async () => {
    const c = await darDeAlta(e);
    for (const pin of ["12345", "abcdef", "1234567", ""]) expect((await pinPost(e, c.token, pin)).status).toBe(400);
    expect((await cred(c.concesionId)).pinFallosSeguidos).toBe(0);
  });
});

describe("bloqueo progresivo del PIN", () => {
  test("tras 3 fallos se bloquea; ni el PIN correcto entra mientras dure; luego se levanta y reinicia", async () => {
    const c = await darDeAlta(e);
    expect((await pinPost(e, c.token, "000001")).status).toBe(401);
    expect((await pinPost(e, c.token, "000002")).status).toBe(401);
    const tercero = await pinPost(e, c.token, "000003");
    expect(tercero.status).toBe(429);
    expect(tercero.headers.get("retry-after")).toBe("60");
    expect(await tercero.text()).toContain("1 minuto");

    const bloqueado = await pinPost(e, c.token, c.pin); // correcto, pero bloqueado
    expect(bloqueado.status).toBe(429);
    expect(tokenDePagina(await bloqueado.text())).toBeNull();

    avanzar(61);
    const ok = await pinPost(e, c.token, c.pin);
    expect(ok.status).toBe(200);
    expect(await cred(c.concesionId)).toMatchObject({ pinFallosSeguidos: 0, bloqueadoHasta: null });
  });

  test("las esperas crecen: 1, 2, 4… minutos", async () => {
    const c = await darDeAlta(e);
    const esperas: number[] = [];
    for (let i = 0; i < 6; i++) {
      const r = await pinPost(e, c.token, "999999");
      const hasta = (await cred(c.concesionId)).bloqueadoHasta;
      if (r.status === 429 && hasta) { esperas.push(Math.round((hasta.getTime() - e.reloj.ahora.getTime()) / 60_000)); avanzar(Number(r.headers.get("retry-after")) + 1); }
    }
    expect(esperas).toEqual([1, 2, 4, 8]);
  });

  test("30 intentos en paralelo (con IPs distintas) no pasan del umbral de la credencial", async () => {
    const c = await darDeAlta(e);
    const rs = await Promise.all(Array.from({ length: 30 }, (_, i) => pinPost(e, c.token, String(100000 + i))));
    const conteo = (await cred(c.concesionId)).pinFallosSeguidos;
    expect(rs.filter((r) => r.status === 401)).toHaveLength(2); // solo 2 intentos "libres"; el resto, bloqueados
    expect(conteo).toBe(3);
  });

  test("regenerar el PIN limpia el bloqueo y el PIN anterior deja de servir", async () => {
    const c = await darDeAlta(e);
    for (let i = 0; i < 3; i++) await pinPost(e, c.token, "000009");
    expect((await pinPost(e, c.token, c.pin)).status).toBe(429);
    const nuevo = hashPin(CONFIG.pinSecreto, c.concesionId, "246810");
    await entrega(e, { tipo: "credencial.pin_regenerado", idempotency_key: `credencial.pin_regenerado:${c.concesionId}:z9`, emitido_en: e.reloj.ahora.toISOString(), carga: { concesion_id: c.concesionId, hash_pin: nuevo, actor_id: "v" } });
    expect((await pinPost(e, c.token, c.pin)).status).toBe(401); // el viejo ya no
    expect((await pinPost(e, c.token, "246810")).status).toBe(200);
  });

  test("límite de ritmo por IP: la 11.ª petición del minuto desde la misma IP recibe 429", async () => {
    const c = await darDeAlta(e);
    let ultimo = 0;
    for (let i = 0; i < 11; i++) ultimo = (await pinPost(e, "C".repeat(43), "111111", "198.51.100.77")).status;
    expect(ultimo).toBe(429);
    void c;
  });
});

describe("estado de la credencial al entrar", () => {
  test("suspendida, revocada o vencida: el PIN correcto NO da token y se explica por qué", async () => {
    const s = await darDeAlta(e);
    await entrega(e, eventoCambio(e, "concesion.suspendida", s.concesionId));
    const rs = await pinPost(e, s.token, s.pin);
    expect(rs.status).toBe(403);
    expect(await rs.text()).toContain("suspendido");
    expect(tokenDePagina(await (await pinPost(e, s.token, s.pin)).text())).toBeNull();

    await entrega(e, eventoCambio(e, "concesion.reactivada", s.concesionId));
    expect((await pinPost(e, s.token, s.pin)).status).toBe(200); // reactivada: vuelve a entrar

    const r = await darDeAlta(e);
    await entrega(e, eventoCambio(e, "concesion.revocada", r.concesionId));
    const rr = await pinPost(e, r.token, r.pin);
    expect(rr.status).toBe(403);
    expect(await rr.text()).toContain("revocado");

    const v = await darDeAlta(e, { vence: new Date(e.reloj.ahora.getTime() + 60_000).toISOString() });
    expect((await pinPost(e, v.token, v.pin)).status).toBe(200);
    avanzar(61);
    const rv = await pinPost(e, v.token, v.pin);
    expect(rv.status).toBe(403);
    expect(await rv.text()).toContain("venció");
  });

  test("producto vitalicio (sin vencimiento): entra aunque pasen años", async () => {
    const c = await darDeAlta(e, { vence: null });
    avanzar(60 * 60 * 24 * 365 * 5);
    expect((await pinPost(e, c.token, c.pin)).status).toBe(200);
  });
});

describe("logs: el token del enlace y el PIN nunca se registran", () => {
  test("ninguna línea de log contiene el token, el PIN ni el JWT", async () => {
    e.lineas.length = 0;
    const c = await darDeAlta(e, { pin: "777888" });
    const r = await pinPost(e, c.token, "777888");
    const jwt = tokenDePagina(await r.text())!;
    await pinPost(e, c.token, "000000");
    const log = e.lineas.join("\n");
    expect(log).toContain("/a/:token"); // la ruta se registra como patrón
    for (const secreto of [c.token, "777888", jwt]) expect(log).not.toContain(secreto);
    expect(log).toContain("id_peticion");
  });
});
