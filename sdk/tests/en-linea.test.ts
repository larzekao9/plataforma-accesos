import { describe, expect, test } from "vitest";
import { crearValidador } from "../src/index.ts";
import { AUD, ISS } from "./ayudas.ts";

const UUID = "11111111-1111-4111-8111-111111111111";
function fake(responder: (ruta: string, init: RequestInit) => Response | Promise<Response>) {
  const llamadas: Array<{ ruta: string; auth: string | null; cuerpo: unknown }> = [];
  const f = (async (url: string, init: RequestInit) => {
    const ruta = new URL(url).pathname;
    llamadas.push({ ruta, auth: new Headers(init.headers).get("authorization"), cuerpo: JSON.parse(String(init.body)) });
    return responder(ruta, init);
  }) as unknown as typeof fetch;
  return { f, llamadas };
}
const sdk = (f: typeof fetch, extra: object = {}) => crearValidador({ validadorUrl: "https://acceso.test", issuer: ISS, audience: AUD, apiKey: "pak_clave", fetch: f, timeoutMs: 50, ...extra });

describe("validarEnLinea", () => {
  test("válido e inválido, con la API key en Authorization", async () => {
    const { f, llamadas } = fake((ruta) => Response.json(ruta === "/v1/validar" ? { valido: true, sub: UUID, aud: AUD, exp: 123, version_sesion: 2 } : {}));
    expect(await sdk(f).validarEnLinea("tok")).toEqual({ valido: true, sub: UUID, exp: 123, versionSesion: 2 });
    expect(llamadas[0]).toMatchObject({ ruta: "/v1/validar", auth: "Bearer pak_clave", cuerpo: { token: "tok" } });
    const g = fake(() => Response.json({ valido: false, motivo: "suspendido" }));
    expect(await sdk(g.f).validarEnLinea("tok")).toEqual({ valido: false, motivo: "suspendido" });
  });
  test("401 → api_key_invalida; 500, caída, timeout o respuesta rara → validador_no_disponible", async () => {
    expect(await sdk(fake(() => new Response("no", { status: 401 })).f).validarEnLinea("t")).toEqual({ valido: false, motivo: "api_key_invalida" });
    for (const r of [() => new Response("x", { status: 500 }), () => { throw new Error("ECONNREFUSED"); }, () => Response.json({ cualquier: "cosa" }), () => new Promise<Response>(() => undefined)]) {
      expect(await sdk(fake(r as never).f).validarEnLinea("t")).toEqual({ valido: false, motivo: "validador_no_disponible" });
    }
  });
  test("sin apiKey en la configuración: error claro (no se llama a nada)", async () => {
    const { f, llamadas } = fake(() => Response.json({}));
    await expect(crearValidador({ validadorUrl: "https://a.test", issuer: ISS, audience: AUD, fetch: f }).validarEnLinea("t")).rejects.toThrow(/apiKey/);
    expect(llamadas).toHaveLength(0);
  });
  test("circuit breaker: tras 5 fallos seguidos deja de llamar y responde al instante", async () => {
    const { f, llamadas } = fake(() => new Response("x", { status: 503 }));
    const a = sdk(f);
    for (let i = 0; i < 12; i++) expect((await a.validarEnLinea("t")).valido).toBe(false);
    expect(llamadas).toHaveLength(5);
  });
});

describe("renovar", () => {
  test("renovado y no renovado", async () => {
    const ok = fake(() => Response.json({ renovado: true, token: "t".repeat(30), exp: 999, version_sesion: 1 }));
    expect(await sdk(ok.f).renovar("viejo")).toEqual({ renovado: true, token: "t".repeat(30), exp: 999, versionSesion: 1 });
    expect(ok.llamadas[0]!.ruta).toBe("/v1/renovar");
    expect(await sdk(fake(() => Response.json({ renovado: false, motivo: "revocado" })).f).renovar("x")).toEqual({ renovado: false, motivo: "revocado" });
    expect(await sdk(fake(() => new Response("x", { status: 502 })).f).renovar("x")).toEqual({ renovado: false, motivo: "validador_no_disponible" });
  });
});

describe("entrar (el PIN se pide dentro del producto)", () => {
  test("envía enlace, PIN e IP con la API key y devuelve el token", async () => {
    const { f, llamadas } = fake(() => Response.json({ ok: true, token: "t".repeat(30), exp: 999 }));
    const r = await sdk(f).entrar({ enlace: "E".repeat(43), pin: "123456", ip: "203.0.113.7" });
    expect(r).toEqual({ ok: true, token: "t".repeat(30), exp: 999 });
    expect(llamadas[0]).toMatchObject({ ruta: "/v1/entrar", auth: "Bearer pak_clave", cuerpo: { enlace: "E".repeat(43), pin: "123456", ip: "203.0.113.7" } });
  });
  test("errores de negocio: credenciales, bloqueado (con minutos), suspendido, revocado, vencido", async () => {
    for (const error of ["credenciales", "suspendido", "revocado", "vencido"] as const) {
      expect(await sdk(fake(() => Response.json({ ok: false, error })).f).entrar({ enlace: "E".repeat(43), pin: "000000" })).toEqual({ ok: false, error });
    }
    expect(await sdk(fake(() => Response.json({ ok: false, error: "bloqueado", minutos: 4 })).f).entrar({ enlace: "E".repeat(43), pin: "000000" })).toEqual({ ok: false, error: "bloqueado", minutos: 4 });
  });
  test("401 → api_key_invalida; caída, 500 o respuesta rara → validador_no_disponible (nunca se entra a ciegas)", async () => {
    expect(await sdk(fake(() => new Response("x", { status: 401 })).f).entrar({ enlace: "E".repeat(43), pin: "1" })).toEqual({ ok: false, error: "api_key_invalida" });
    for (const r of [() => new Response("x", { status: 500 }), () => { throw new Error("ECONNREFUSED"); }, () => Response.json({ ok: true }), () => Response.json({ ok: false, error: "inventado" })]) {
      expect(await sdk(fake(r as never).f).entrar({ enlace: "E".repeat(43), pin: "1" })).toEqual({ ok: false, error: "validador_no_disponible" });
    }
  });
});
