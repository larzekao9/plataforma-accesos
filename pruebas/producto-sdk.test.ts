import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { crearValidador, type ConfigValidador } from "../sdk/src/index.ts";
import { crearProductoPrueba } from "../sdk/ejemplo/producto-prueba.ts";
// Esta prueba cablea el validador REAL con el SDK REAL y el producto de ejemplo (sin red: el fetch del SDK entra directo a la app).
import { crearEntorno, crearKey, darDeAlta, entrega, eventoCambio, eventoEmitida, pinPost, tokenDePagina, CONFIG, type Entorno } from "../validador/tests/ayudas.ts";

let e: Entorno;
let apiKey: string;
const caido = { activo: false };
beforeAll(async () => { e = await crearEntorno(); apiKey = await crearKey(e, "microcurso"); });
afterAll(async () => { await e.cerrar(); });
const avanzar = (s: number) => { e.reloj.ahora = new Date(e.reloj.ahora.getTime() + s * 1000); };

/** El `fetch` del SDK llega directo al validador (o falla si el validador está "caído"). */
const fetchAlValidador = (async (url: string | URL | Request, init?: RequestInit) => {
  if (caido.activo) throw new Error("ECONNREFUSED");
  return e.app.request(new URL(String(url)).pathname, init);
}) as unknown as typeof fetch;

const sdkConfig = (extra: Partial<ConfigValidador> = {}): ConfigValidador => ({
  validadorUrl: CONFIG.issuer, issuer: CONFIG.issuer, audience: "microcurso", apiKey, fetch: fetchAlValidador, ahora: () => e.reloj.ahora, ...extra,
});
const nuevoProducto = (extra: Partial<ConfigValidador> = {}) => crearProductoPrueba({ sdk: sdkConfig(extra) });

const entrar = (producto: ReturnType<typeof nuevoProducto>, token: string) =>
  producto(new Request("http://producto.test/entrar", { method: "POST", body: new URLSearchParams({ access_token: token }) }));
const ver = (producto: ReturnType<typeof nuevoProducto>, cookie: string) =>
  producto(new Request("http://producto.test/", { headers: { cookie } }));
const cookieDe = (r: Response) => r.headers.get("set-cookie")!.split(";")[0]!;

/** El cliente completo: link + PIN en el portal → el HTML entrega el access_token al producto. */
async function obtenerToken(slug = "microcurso", o: Parameters<typeof darDeAlta>[1] = {}) {
  const c = await darDeAlta(e, { slug, ...o });
  const jwt = tokenDePagina(await (await pinPost(e, c.token, c.pin)).text())!;
  return { c, jwt };
}

describe("producto de prueba protegido con el SDK", () => {
  test("flujo completo: portal → /entrar → sesión local → contenido protegido; sin sesión no se entra", async () => {
    const p = nuevoProducto();
    const { jwt } = await obtenerToken();
    expect((await ver(p, "")).status).toBe(401);
    const r = await entrar(p, jwt);
    expect(r.status).toBe(303);
    expect(r.headers.get("set-cookie")).toMatch(/HttpOnly/);
    const pagina = await ver(p, cookieDe(r));
    expect(pagina.status).toBe(200);
    expect(await pagina.text()).toContain("Contenido protegido");
    expect((await ver(p, "producto_sesion=inventada")).status).toBe(401);
  });

  test("un token de OTRO producto es rechazado", async () => {
    const p = nuevoProducto(); // este producto es "microcurso"
    const { jwt } = await obtenerToken("otro-curso");
    const r = await entrar(p, jwt);
    expect(r.status).toBe(401);
    expect(await r.text()).toContain("aud_invalido");
  });

  test("un token vencido es rechazado", async () => {
    const p = nuevoProducto();
    const { jwt } = await obtenerToken("microcurso", { ttl: 60 });
    avanzar(61);
    expect(await (await entrar(p, jwt)).text()).toContain("token_vencido");
  });

  test("token alterado, basura o ausente: rechazado", async () => {
    const p = nuevoProducto();
    const { jwt } = await obtenerToken();
    for (const t of [jwt.slice(0, -5) + "AAAAA", "basura", ""]) expect((await entrar(p, t)).status).toBe(401);
  });

  test("con gestion apagado el cliente entra igual (el alta queda sin confirmar, pero el validador y el producto funcionan)", async () => {
    e.gestion.responde = "red";
    const { evento, cred } = eventoEmitida(e, { slug: "microcurso" });
    expect((await entrega(e, evento)).status).toBe(503); // gestion no confirma → se reintentará
    const jwt = tokenDePagina(await (await pinPost(e, cred.token, cred.pin)).text())!;
    e.gestion.responde = 200;
    const p = nuevoProducto();
    const r = await entrar(p, jwt);
    expect(r.status).toBe(303);
    expect((await ver(p, cookieDe(r))).status).toBe(200);
  });

  test("con el validador caído: el producto sigue con el JWKS cacheado (gracia) y deja de aceptar entradas nuevas tras la gracia", async () => {
    const p = nuevoProducto({ graciaSegundos: 1800 });
    const a = await obtenerToken();
    const sesion = cookieDe(await entrar(p, a.jwt)); // JWKS descargado y cacheado
    caido.activo = true;
    try {
      const b = await obtenerToken().catch(() => null); // (el portal sí está, es el SDK quien ve "caído")
      avanzar(400); // caché vencida, validador caído, dentro de la gracia
      expect((await ver(p, sesion)).status).toBe(200);
      if (b) expect((await entrar(p, b.jwt)).status).toBe(303);
      avanzar(1900); // fuera de la gracia
      const c = await obtenerToken().catch(() => null);
      if (c) expect((await entrar(p, c.jwt)).status).toBe(401);
    } finally { caido.activo = false; }
  });
});

describe("renovación transparente y límite de la revocación", () => {
  test("la sesión local dura MÁS que el token: el producto renueva en segundo plano sin pedir el PIN", async () => {
    const p = nuevoProducto();
    const { jwt } = await obtenerToken("microcurso", { ttl: 600 });
    const cookie = cookieDe(await entrar(p, jwt));
    for (let i = 0; i < 12; i++) { // 12 × 2,5 min = 30 min; el token original vivía 10
      avanzar(150);
      expect((await ver(p, cookie)).status, `minuto ${(i + 1) * 2.5}`).toBe(200);
    }
  });

  test("si el cliente no vuelve a tiempo y el token vence sin renovarse, hay que entrar de nuevo con el PIN (no se confunde con una suspensión)", async () => {
    const p = nuevoProducto();
    const { jwt } = await obtenerToken("microcurso", { ttl: 600 });
    const cookie = cookieDe(await entrar(p, jwt));
    avanzar(700); // pasó todo el token sin ninguna visita
    const r = await ver(p, cookie);
    expect(r.status).toBe(401);
    expect(await r.text()).toContain("Vuelve a abrir tu enlace");
  });

  test("suspender: se nota, como máximo, en la siguiente renovación (límite documentado); mientras el token es reciente el producto sigue", async () => {
    const p = nuevoProducto();
    const { c, jwt } = await obtenerToken("microcurso", { ttl: 900 });
    const cookie = cookieDe(await entrar(p, jwt));
    await entrega(e, eventoCambio(e, "concesion.suspendida", c.concesionId));

    avanzar(100); // al token le queda más de 2/3 de vida: aún no toca renovar
    expect((await ver(p, cookie)).status).toBe(200); // ← el límite: sigue hasta la próxima renovación
    avanzar(700); // le queda poco: el producto renueva y el validador dice que no
    const r = await ver(p, cookie);
    expect(r.status).toBe(403);
    expect((await ver(p, cookie)).status).toBe(401); // la sesión local se cerró
  });

  test("el SDK offline ACEPTA un token de una credencial ya revocada hasta que venza; validarEnLinea y renovar lo rechazan al instante", async () => {
    const { c, jwt } = await obtenerToken();
    await entrega(e, eventoCambio(e, "concesion.revocada", c.concesionId));
    const sdk = crearValidador(sdkConfig());
    expect((await sdk.verificar(jwt)).valido).toBe(true); // offline: no sabe nada de la revocación (por diseño)
    expect(await sdk.validarEnLinea(jwt)).toEqual({ valido: false, motivo: "revocado" });
    expect(await sdk.renovar(jwt)).toEqual({ renovado: false, motivo: "revocado" });
  });

  test("rotación de claves: tokens firmados con la clave nueva se aceptan sin reiniciar el producto", async () => {
    const { rotarClave } = await import("../validador/src/casos-uso/index.ts");
    const p = nuevoProducto();
    const a = await obtenerToken();
    await entrar(p, a.jwt); // el SDK cachea el JWKS con la clave vieja
    await rotarClave(e.d);
    avanzar(60);
    const b = await obtenerToken(); // ahora lo firma la clave nueva (kid desconocido para la caché)
    expect((await entrar(p, b.jwt)).status).toBe(303);
  });

  test("API key incorrecta en el producto: renovar falla con api_key_invalida (no se confunde con una caída)", async () => {
    const sdk = crearValidador(sdkConfig({ apiKey: "pak_" + "A".repeat(43) }));
    const { jwt } = await obtenerToken();
    expect(await sdk.renovar(jwt)).toEqual({ renovado: false, motivo: "api_key_invalida" });
  });
});
