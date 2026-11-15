import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify, SignJWT, errors, generateKeyPair } from "jose";
import { claveActiva, jwks, retirarClavesViejas, rotarClave, GRACIA_RETIRO_SEGUNDOS } from "../src/casos-uso/index.ts";
import { descifrarPrivada, generarPar } from "../src/seguridad/claves.ts";
import { firmarToken } from "../src/seguridad/tokens.ts";
import { hashApiKey, nuevaApiKey, pareceApiKey } from "../src/seguridad/apikeys.ts";
import { leerConfig } from "../src/config/index.ts";
import { clavesFirma } from "../src/datos/esquema.ts";
import { CONFIG, crearEntorno, type Entorno } from "./ayudas.ts";

let e: Entorno;
beforeAll(async () => { e = await crearEntorno(); });
afterAll(async () => { await e.cerrar(); });

describe("claves de firma", () => {
  test("la privada se guarda cifrada con la maestra y ligada a su kid", async () => {
    const par = await generarPar(CONFIG.claveMaestra, "kid-a");
    expect(par.privadaCifrada).not.toContain('"d"');
    expect(par.publica).not.toHaveProperty("d"); // el JWK público NO lleva la parte privada
    expect(descifrarPrivada(CONFIG.claveMaestra, "kid-a", par.privadaCifrada)).toHaveProperty("d");
    expect(() => descifrarPrivada(CONFIG.claveMaestra, "kid-b", par.privadaCifrada)).toThrow(); // otro kid: no descifra
    expect(() => descifrarPrivada(Buffer.alloc(32, 9), "kid-a", par.privadaCifrada)).toThrow(); // otra maestra: no descifra
    expect(par.publica).toMatchObject({ kty: "OKP", crv: "Ed25519", alg: "EdDSA", use: "sig", kid: "kid-a" });
  });

  test("en la base solo hay la privada cifrada: ni la maestra ni la privada en claro", async () => {
    await claveActiva(e.d);
    const filas = await e.db.select().from(clavesFirma);
    const volcado = JSON.stringify(filas);
    expect(volcado).not.toContain(CONFIG.claveMaestra.toString("base64"));
    expect(volcado).not.toMatch(/"d"\s*:/);
  });

  test("hay una única clave ACTIVA aunque se pida muchas veces a la vez", async () => {
    const e2 = await crearEntorno();
    await Promise.all(Array.from({ length: 8 }, () => claveActiva(e2.d)));
    expect((await e2.db.select().from(clavesFirma)).filter((k) => k.estado === "ACTIVA")).toHaveLength(1);
    await e2.cerrar();
  });

  test("JWKS público: solo claves públicas, con kid y alg", async () => {
    const { keys } = await jwks(e.d);
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) expect(k).toMatchObject({ kty: "OKP", alg: "EdDSA", use: "sig" });
    expect(JSON.stringify(keys)).not.toMatch(/"d"\s*:/);
  });

  test("rotación: la nueva firma; la vieja sigue verificando tokens ya emitidos y sale del JWKS tras la gracia", async () => {
    const e2 = await crearEntorno();
    const vieja = await claveActiva(e2.d);
    const { token } = await firmarToken({ iss: CONFIG.issuer, aud: "p", sub: "s", ttlSegundos: 900 }, vieja.kid, vieja.clave, e2.reloj.ahora);
    const { kid } = await rotarClave(e2.d);
    expect(kid).not.toBe(vieja.kid);
    expect((await claveActiva(e2.d)).kid).toBe(kid);
    const ks = (await jwks(e2.d)).keys.map((k) => k.kid);
    expect(ks).toEqual(expect.arrayContaining([kid, vieja.kid]));
    await expect(jwtVerify(token, createLocalJWKSet(await jwks(e2.d)), { currentDate: e2.reloj.ahora })).resolves.toBeTruthy(); // token viejo aún válido

    expect(await retirarClavesViejas(e2.d)).toBe(0); // todavía dentro de la gracia
    e2.reloj.ahora = new Date(e2.reloj.ahora.getTime() + (GRACIA_RETIRO_SEGUNDOS + 5) * 1000);
    expect(await retirarClavesViejas(e2.d)).toBe(1);
    expect((await jwks(e2.d)).keys.map((k) => k.kid)).toEqual([kid]);
    await e2.cerrar();
  });
});

describe("token de acceso (JWT)", () => {
  async function emitir(over: Partial<{ ttl: number; aud: string }> = {}) {
    const k = await claveActiva(e.d);
    const { token, reclamos } = await firmarToken({ iss: CONFIG.issuer, aud: over.aud ?? "microcurso", sub: "11111111-1111-4111-8111-111111111111", ttlSegundos: over.ttl ?? 900 }, k.kid, k.clave, e.reloj.ahora);
    return { token, reclamos, kid: k.kid };
  }

  test("cabecera: EdDSA, kid y typ at+jwt; reclamos: iss, aud, sub opaco, exp = ttl, jti único", async () => {
    const a = await emitir(), b = await emitir();
    expect(decodeProtectedHeader(a.token)).toEqual({ alg: "EdDSA", kid: a.kid, typ: "at+jwt" });
    expect(a.reclamos).toMatchObject({ iss: CONFIG.issuer, aud: "microcurso", sub: "11111111-1111-4111-8111-111111111111" });
    expect(a.reclamos.exp - a.reclamos.iat).toBe(900);
    expect(a.reclamos.jti).not.toBe(b.reclamos.jti);
    expect(Object.keys(a.reclamos).sort()).toEqual(["aud", "exp", "iat", "iss", "jti", "sub"]); // sin datos personales
  });

  test("se verifica con el JWKS público; aud equivocado, vencido, alg none y typ incorrecto se rechazan", async () => {
    const { token } = await emitir();
    const conjunto = createLocalJWKSet(await jwks(e.d));
    const base = { issuer: CONFIG.issuer, audience: "microcurso", algorithms: ["EdDSA"], typ: "at+jwt", currentDate: e.reloj.ahora };
    await expect(jwtVerify(token, conjunto, base)).resolves.toBeTruthy();
    await expect(jwtVerify(token, conjunto, { ...base, audience: "otro-producto" })).rejects.toBeInstanceOf(errors.JWTClaimValidationFailed);
    await expect(jwtVerify(token, conjunto, { ...base, issuer: "https://falso.test" })).rejects.toBeInstanceOf(errors.JWTClaimValidationFailed);
    await expect(jwtVerify(token, conjunto, { ...base, currentDate: new Date(e.reloj.ahora.getTime() + 901_000) })).rejects.toBeInstanceOf(errors.JWTExpired);
    await expect(jwtVerify(token, conjunto, { ...base, typ: "JWT" })).rejects.toThrow();

    const sinFirma = `${Buffer.from('{"alg":"none","typ":"at+jwt"}').toString("base64url")}.${token.split(".")[1]}.`;
    await expect(jwtVerify(sinFirma, conjunto, base)).rejects.toThrow();
    const [h, p, f] = token.split(".");
    const alterado = `${h}.${Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p!, "base64url").toString()), aud: "otro" })).toString("base64url")}.${f}`;
    await expect(jwtVerify(alterado, conjunto, { ...base, audience: "otro" })).rejects.toThrow(); // firma ya no coincide
  });

  test("un token firmado por OTRA clave (atacante) no verifica", async () => {
    const { privateKey } = await generateKeyPair("EdDSA", { crv: "Ed25519" });
    const falso = await new SignJWT({ iss: CONFIG.issuer, aud: "microcurso", sub: "x" }).setProtectedHeader({ alg: "EdDSA", kid: (await claveActiva(e.d)).kid, typ: "at+jwt" }).setExpirationTime("1h").sign(privateKey);
    await expect(jwtVerify(falso, createLocalJWKSet(await jwks(e.d)))).rejects.toThrow();
  });
});

describe("API keys y configuración", () => {
  test("formato reconocible y hash determinista; la clave en claro no se deriva del hash", () => {
    const k = nuevaApiKey();
    expect(pareceApiKey(k)).toBe(true);
    expect(pareceApiKey("pak_corta")).toBe(false);
    expect(hashApiKey(k)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashApiKey(k)).not.toContain(k);
    expect(nuevaApiKey()).not.toBe(k);
  });
  test("configuración: falta o débil → error sin imprimir el valor", () => {
    const ok = { VALIDADOR_CLAVE_MAESTRA: Buffer.alloc(32, 1).toString("base64"), PIN_HMAC_SECRETO: "p".repeat(32), EVENTOS_HMAC_SECRETO: "e".repeat(32), VALIDADOR_ISSUER: "https://a.test/" };
    expect(leerConfig(ok).issuer).toBe("https://a.test");
    expect(leerConfig(ok).gestionUrl).toBeNull();
    expect(() => leerConfig({ ...ok, VALIDADOR_CLAVE_MAESTRA: "AAAA" })).toThrow(/32 bytes/);
    expect(() => leerConfig({ ...ok, PIN_HMAC_SECRETO: undefined })).toThrow(/PIN_HMAC_SECRETO/);
    try { leerConfig({ ...ok, EVENTOS_HMAC_SECRETO: "secretocorto" }); } catch (x) { expect(String(x)).not.toContain("secretocorto"); }
  });
});
