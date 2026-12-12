import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { ErrorApp } from "@plataforma/contratos";
import { SignJWT } from "jose";
import { actorDeSesion, crearVendedor, iniciarSesion } from "../src/casos-uso/index.ts";
import { leerConfig } from "../src/config/index.ts";
import { bloqueadoHasta, estaBloqueado, minutosDeBloqueo, segundosDeEspera } from "../src/dominio/index.ts";
import { crearLogger, ocultar } from "../src/registro/log.ts";
import { cifrar, descifrar, indiceCiego } from "../src/seguridad/datos-personales.ts";
import { hashClave, verificarClave } from "../src/seguridad/clave.ts";
import { firmarSesion, leerSesion } from "../src/seguridad/sesion.ts";
import { generadorSeguro } from "../src/seguridad/aleatorio.ts";
import { crearEntorno, CONFIG_PRUEBA, type Entorno } from "./ayudas.ts";

const codigo = async (p: Promise<unknown>) => { try { await p; return "OK"; } catch (x) { if (x instanceof ErrorApp) return x.codigo; throw x; } };

describe("contraseñas (scrypt)", () => {
  test("verifica la correcta y rechaza la errónea; hashes con sal distinta", async () => {
    const h = await hashClave("una-clave-larga-1", 2 ** 14);
    expect(await verificarClave("una-clave-larga-1", h)).toBe(true);
    expect(await verificarClave("otra-clave-larga", h)).toBe(false);
    expect(h).not.toBe(await hashClave("una-clave-larga-1", 2 ** 14));
    expect(h).not.toContain("una-clave");
  });
  test("un hash corrupto o con costo fuera de rango no agota memoria: se rechaza", async () => {
    expect(await verificarClave("x", "scrypt$99999999$AA==$AA==")).toBe(false);
    expect(await verificarClave("x", "basura")).toBe(false);
    expect(await verificarClave("x", "scrypt$3$AA==$AA==")).toBe(false);
  });
});

describe("datos personales", () => {
  const k = Buffer.alloc(32, 7);
  test("cifra y descifra (AES-GCM); cada cifrado es distinto; alterarlo falla", () => {
    const c = cifrar(k, "Ana Pérez");
    expect(descifrar(k, c)).toBe("Ana Pérez");
    expect(c).not.toContain("Ana");
    expect(cifrar(k, "Ana Pérez")).not.toBe(c);
    const partes = c.split("$"); partes[3] = Buffer.from("zzzz").toString("base64url");
    expect(() => descifrar(k, partes.join("$"))).toThrow();
    expect(() => descifrar(Buffer.alloc(32, 8), c)).toThrow();
  });
  test("índice ciego: estable y normalizado", () => {
    expect(indiceCiego(k, " Ana@X.com ")).toBe(indiceCiego(k, "ana@x.com"));
    expect(indiceCiego(k, "a@x.com")).not.toBe(indiceCiego(Buffer.alloc(32, 9), "a@x.com"));
  });
});

describe("sesión del personal (jose)", () => {
  const ahora = new Date("2026-11-15T12:00:00Z");
  const sec = "s".repeat(40);
  test("firma y lee; vence; secreto distinto rechazado", async () => {
    const t = await firmarSesion({ sub: "u1", rol: "vendedor" }, sec, ahora, 60);
    expect(await leerSesion(t, sec, ahora)).toEqual({ sub: "u1", rol: "vendedor" });
    expect(await leerSesion(t, sec, new Date(ahora.getTime() + 61_000))).toBeNull();
    expect(await leerSesion(t, "x".repeat(40), ahora)).toBeNull();
    expect(await leerSesion("no-es-un-jwt", sec, ahora)).toBeNull();
  });
  test("rechaza alg none y un rol inventado", async () => {
    const sinFirma = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString("base64url")}.${Buffer.from('{"sub":"u1","rol":"administrador","iss":"plataforma-gestion","aud":"gestion-panel","exp":9999999999}').toString("base64url")}.`;
    expect(await leerSesion(sinFirma, sec, ahora)).toBeNull();
    const raro = await new SignJWT({ rol: "root" }).setProtectedHeader({ alg: "HS256" }).setSubject("u").setIssuer("plataforma-gestion").setAudience("gestion-panel").setExpirationTime("1h").sign(new TextEncoder().encode(sec));
    expect(await leerSesion(raro, sec, new Date())).toBeNull();
  });
});

describe("azar seguro", () => {
  test("token de 43 caracteres base64url, PIN de 6 dígitos, valores distintos", () => {
    const g = generadorSeguro;
    expect(g.token()).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(g.token()).not.toBe(g.token());
    for (let i = 0; i < 200; i++) expect(g.pin()).toMatch(/^\d{6}$/);
  });
});

describe("configuración", () => {
  const ok = {
    GESTION_CLAVE_DATOS: Buffer.alloc(32, 1).toString("base64"), GESTION_CLAVE_INDICE: Buffer.alloc(32, 2).toString("base64"),
    GESTION_SESION_SECRETO: "s".repeat(32), EVENTOS_HMAC_SECRETO: "e".repeat(32), PIN_HMAC_SECRETO: "p".repeat(32), VALIDADOR_URL: "https://a.test/",
  };
  test("lee y normaliza", () => expect(leerConfig(ok).validadorUrl).toBe("https://a.test"));
  test("separa la URL interna de la pública y normaliza barras", () => {
    const config = leerConfig({ ...ok, VALIDADOR_URL: "http://127.0.0.1:3001/", VALIDADOR_URL_PUBLICA: "https://acceso.test///" });
    expect(config.validadorUrl).toBe("http://127.0.0.1:3001");
    expect(config.validadorUrlPublica).toBe("https://acceso.test");
  });
  test("sin URL pública o con plantilla vacía conserva la URL anterior", () => {
    expect(leerConfig(ok).validadorUrlPublica).toBe("https://a.test");
    expect(leerConfig({ ...ok, VALIDADOR_URL_PUBLICA: "" }).validadorUrlPublica).toBe("https://a.test");
  });
  test.each(["http://acceso.test", "no-es-url", "https://user:secret@acceso.test", "https://acceso.test/a", "https://acceso.test?x=1", "https://acceso.test#x", "https://acceso.test/?", "https://acceso.test/../", "https://acceso.test\\\\otro.test"])("rechaza URL pública inválida sin revelar su valor: %s", (valor) => {
    expect(() => leerConfig({ ...ok, VALIDADOR_URL_PUBLICA: valor })).toThrow(/VALIDADOR_URL_PUBLICA/);
    try { leerConfig({ ...ok, VALIDADOR_URL_PUBLICA: valor }); } catch (e) { expect(String(e)).not.toContain(valor); }
  });
  test("falta o es débil: error SIN imprimir el valor", () => {
    expect(() => leerConfig({ ...ok, PIN_HMAC_SECRETO: undefined })).toThrow(/PIN_HMAC_SECRETO/);
    expect(() => leerConfig({ ...ok, GESTION_SESION_SECRETO: "corta" })).toThrow(/demasiado corta/);
    expect(() => leerConfig({ ...ok, GESTION_CLAVE_DATOS: "AAAA" })).toThrow(/32 bytes/);
    try { leerConfig({ ...ok, GESTION_SESION_SECRETO: "secretocorto" }); } catch (e) { expect(String(e)).not.toContain("secretocorto"); }
  });
});

describe("dominio puro: bloqueo de login y backoff", () => {
  test("bloqueo progresivo 1,2,4… con tope de 60 minutos", () => {
    expect([0, 4, 5, 6, 7, 8, 20].map(minutosDeBloqueo)).toEqual([0, 0, 1, 2, 4, 8, 60]);
    const t = new Date("2026-11-15T12:00:00Z");
    expect(bloqueadoHasta(4, t)).toBeNull();
    expect(bloqueadoHasta(5, t)?.toISOString()).toBe("2026-11-15T12:01:00.000Z");
    expect(estaBloqueado(bloqueadoHasta(5, t), new Date(t.getTime() + 59_000))).toBe(true);
    expect(estaBloqueado(bloqueadoHasta(5, t), new Date(t.getTime() + 60_000))).toBe(false);
  });
  test("backoff exponencial con jitter y tope; el azar entra por parámetro", () => {
    expect(segundosDeEspera(1, 0.9999999)).toBe(5);
    expect(segundosDeEspera(3, 0.9999999)).toBe(20);
    expect(segundosDeEspera(30, 0.9999999)).toBe(3600);
    expect(segundosDeEspera(3, 0)).toBe(1);
    expect(segundosDeEspera(3, 0.5)).toBeGreaterThan(segundosDeEspera(3, 0.1));
  });
});

describe("logs estructurados", () => {
  test("ocultan secretos aunque estén anidados y llevan el id de petición", () => {
    const lineas: string[] = [];
    const log = crearLogger({ servicio: "gestion" }, (l) => lineas.push(l)).hijo({ id_peticion: "req-1" });
    log.info("emitido", { token: "ABC", pin: "123456", datos: { clave: "x", ok: 1, hashPin: "h", Authorization: "Bearer z" }, lista: [{ secreto: "s" }] });
    const l = lineas[0]!;
    expect(JSON.parse(l)).toMatchObject({ nivel: "info", servicio: "gestion", id_peticion: "req-1", token: "[oculto]", pin: "[oculto]", datos: { ok: 1 } });
    for (const s of ["ABC", "123456", "Bearer", "\"x\""]) expect(l).not.toContain(s);
    expect(ocultar(new Error("boom"))).toEqual({ nombre: "Error", mensaje: "boom" });
  });
});

describe("login del personal", () => {
  let e: Entorno;
  beforeAll(async () => { e = await crearEntorno(); });
  afterAll(async () => { await e.cerrar(); });

  test("administrador entra; la sesión resuelve al actor", async () => {
    const r = await iniciarSesion(e.d, { usuario: "admin", clave: "clave-admin-123" });
    expect(r.actor).toEqual({ id: e.admin.id, rol: "administrador" });
    expect(await actorDeSesion(e.d, r.token)).toEqual(r.actor);
    expect(await actorDeSesion(e.d, undefined)).toBeNull();
    expect(await actorDeSesion(e.d, "basura")).toBeNull();
  });

  test("usuario inexistente y clave errónea responden igual (no se sabe cuál falló)", async () => {
    expect(await codigo(iniciarSesion(e.d, { usuario: "fantasma", clave: "lo-que-sea-123" }))).toBe("credenciales");
    expect(await codigo(iniciarSesion(e.d, { usuario: "admin", clave: "mala-clave-123" }))).toBe("credenciales");
  });

  test("bloqueo progresivo tras 5 fallos; ni la clave correcta entra mientras dure; luego se levanta", async () => {
    await crearVendedor(e.d, e.admin, { usuario: "bloqueable", nombre: "Bloq", clave: "clave-buena-123" });
    for (let i = 0; i < 5; i++) expect(await codigo(iniciarSesion(e.d, { usuario: "bloqueable", clave: "mala-clave-123" }))).toBe("credenciales");
    expect(await codigo(iniciarSesion(e.d, { usuario: "bloqueable", clave: "clave-buena-123" }))).toBe("bloqueado");
    e.reloj.ahora = new Date(e.reloj.ahora.getTime() + 61_000);
    expect(await codigo(iniciarSesion(e.d, { usuario: "bloqueable", clave: "clave-buena-123" }))).toBe("OK");
  });

  test("vendedor suspendido: no inicia sesión y su sesión vigente deja de valer", async () => {
    const v = await crearVendedor(e.d, e.admin, { usuario: "suspendible", nombre: "Susp", clave: "clave-buena-123" });
    const r = await iniciarSesion(e.d, { usuario: "suspendible", clave: "clave-buena-123" });
    expect(r.actor.rol).toBe("vendedor");
    await e.base.exec(`UPDATE gestion.vendedores SET estado = 'SUSPENDIDO' WHERE id = '${v.id}'`);
    expect(await actorDeSesion(e.d, r.token)).toBeNull();
    expect(await codigo(iniciarSesion(e.d, { usuario: "suspendible", clave: "clave-buena-123" }))).toBe("credenciales");
  });

  test("no se puede reusar un usuario entre administradores y vendedores", async () => {
    expect(await codigo(crearVendedor(e.d, e.admin, { usuario: "admin", nombre: "Otro", clave: "clave-buena-123" }))).toBe("usuario_ocupado");
  });

  test("sanity: la configuración de prueba es la que usa el entorno", () => expect(e.d.config).toBe(CONFIG_PRUEBA));
});
