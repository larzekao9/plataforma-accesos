import { beforeAll, describe, expect, test } from "vitest";
import { crearProveedorJwks } from "../src/jwks.ts";
import { crearValidador } from "../src/index.ts";
import { AUD, firmar, ISS, nuevoPar, servidorJwks, type Par } from "./ayudas.ts";

let par: Par;
beforeAll(async () => { par = await nuevoPar("kid-1"); });
const reloj = { t: new Date("2026-11-15T12:00:00Z") };
const avanzar = (s: number) => { reloj.t = new Date(reloj.t.getTime() + s * 1000); };
const config = (srv: ReturnType<typeof servidorJwks>, extra: object = {}) => ({ validadorUrl: "https://acceso.test", issuer: ISS, audience: AUD, fetch: srv.fetch, ahora: () => reloj.t, ...extra });

describe("JWKS cacheado", () => {
  test("se descarga UNA vez y se reutiliza mientras esté fresco (no se llama a la plataforma en cada uso)", async () => {
    const srv = servidorJwks(par);
    const p = crearProveedorJwks(config(srv));
    for (let i = 0; i < 50; i++) await p.obtener();
    expect(srv.estado.llamadas).toBe(1);
    avanzar(301);
    await p.obtener();
    expect(srv.estado.llamadas).toBe(2); // se renovó al vencer la caché
  });

  test("varias peticiones simultáneas comparten UNA sola descarga", async () => {
    const srv = servidorJwks(par);
    const p = crearProveedorJwks(config(srv));
    await Promise.all(Array.from({ length: 30 }, () => p.obtener()));
    expect(srv.estado.llamadas).toBe(1);
  });

  test("stale-if-error: con el validador caído se sigue con la última clave conocida dentro de la gracia", async () => {
    const srv = servidorJwks(par);
    const a = crearValidador(config(srv, { graciaSegundos: 600 }));
    const t = await firmar(par, { ahora: reloj.t });
    expect((await a.verificar(t)).valido).toBe(true);
    srv.estado.modo = "caido";
    avanzar(400); // caché vencida, validador caído
    expect((await a.verificar(t)).valido).toBe(true); // dentro de la gracia: sigue
    avanzar(300); // 700 s desde la última descarga buena > gracia
    expect(await a.verificar(t)).toEqual({ valido: false, motivo: "validador_no_disponible" }); // fuera de la gracia: no se concede a ciegas
  });

  test("sin caché y validador caído: validador_no_disponible (nunca acceso a ciegas)", async () => {
    const srv = servidorJwks(par); srv.estado.modo = "caido";
    const a = crearValidador(config(srv));
    expect(await a.verificar(await firmar(par, { ahora: reloj.t }))).toEqual({ valido: false, motivo: "validador_no_disponible" });
  });

  test("respuestas 500 o JWKS vacío no envenenan la caché", async () => {
    const srv = servidorJwks(par);
    const a = crearValidador(config(srv));
    const t = await firmar(par, { ahora: reloj.t });
    await a.verificar(t);
    for (const modo of ["500", "vacio"] as const) { srv.estado.modo = modo; avanzar(301); expect((await a.verificar(t)).valido).toBe(true); }
  });

  test("timeout: un validador colgado no cuelga al producto", async () => {
    const srv = servidorJwks(par); srv.estado.modo = "lento";
    const a = crearValidador(config(srv, { timeoutMs: 30 }));
    const t0 = Date.now();
    expect((await a.verificar(await firmar(par, { ahora: reloj.t }))).valido).toBe(false);
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});

describe("circuit breaker del JWKS", () => {
  test("tras 5 fallos seguidos el circuito se abre: ya no se llama al validador; tras la pausa prueba una vez y se cierra al recuperarse", async () => {
    const srv = servidorJwks(par); srv.estado.modo = "caido";
    const p = crearProveedorJwks(config(srv));
    for (let i = 0; i < 5; i++) await p.obtener().catch(() => null);
    expect(srv.estado.llamadas).toBe(5);
    for (let i = 0; i < 10; i++) await p.obtener().catch(() => null);
    expect(srv.estado.llamadas).toBe(5); // circuito abierto: rechazo inmediato, sin llamar

    srv.estado.modo = "ok";
    avanzar(31); // pasa el tiempo abierto → medio abierto: una prueba
    await p.obtener();
    expect(srv.estado.llamadas).toBe(6);
    await p.obtener();
    expect(srv.estado.llamadas).toBe(6); // cerrado y con caché fresca
  });
});

describe("rotación de claves", () => {
  test("un token firmado con una clave NUEVA (kid desconocido) dispara una re-descarga del JWKS y se acepta", async () => {
    const nueva = await nuevoPar("kid-2");
    const srv = servidorJwks(par);
    const a = crearValidador(config(srv));
    expect((await a.verificar(await firmar(par, { ahora: reloj.t }))).valido).toBe(true); // caché con kid-1
    srv.estado.jwks = { keys: [...par.jwks.keys, ...nueva.jwks.keys] }; // el validador rotó
    avanzar(60); // pasó el mínimo entre forzados, la caché aún está fresca
    expect((await a.verificar(await firmar(nueva, { ahora: reloj.t }))).valido).toBe(true);
    expect(srv.estado.llamadas).toBe(2);
  });

  test("un kid inventado NO provoca una descarga por cada intento (límite de frecuencia)", async () => {
    const srv = servidorJwks(par);
    const a = crearValidador(config(srv));
    await a.verificar(await firmar(par, { ahora: reloj.t }));
    const falso = await firmar(par, { ahora: reloj.t, kid: "inventado" });
    for (let i = 0; i < 20; i++) expect((await a.verificar(falso)).valido).toBe(false);
    expect(srv.estado.llamadas).toBeLessThanOrEqual(2);
  });
});
