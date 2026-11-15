import { beforeAll, describe, expect, test } from "vitest";
import { verificarToken } from "../src/verificar.ts";
import { AUD, firmar, ISS, nuevoPar, SUB, type Par } from "./ayudas.ts";

const AHORA = new Date("2026-11-15T12:00:00Z");
let par: Par, otro: Par;
beforeAll(async () => { par = await nuevoPar("kid-1"); otro = await nuevoPar("kid-1"); /* mismo kid, OTRA clave */ });
const verificar = (token: string, o: Partial<{ audience: string; issuer: string; ahora: Date; jwks: Par["jwks"] }> = {}) =>
  verificarToken({ token, jwks: o.jwks ?? par.jwks, issuer: o.issuer ?? ISS, audience: o.audience ?? AUD, ahora: o.ahora ?? AHORA });

describe("verificarToken (puro, sin red ni reloj real)", () => {
  test("token válido: devuelve sub, aud, iss, exp, iat, jti y kid", async () => {
    const r = await verificar(await firmar(par, { ahora: AHORA }));
    expect(r).toMatchObject({ valido: true, sub: SUB, aud: AUD, iss: ISS, kid: "kid-1" });
    expect(r.valido && r.exp - r.iat).toBe(900);
  });
  test("vencido (justo al llegar exp y después)", async () => {
    const t = await firmar(par, { ahora: AHORA, ttl: 60 });
    expect(await verificar(t, { ahora: new Date(AHORA.getTime() + 59_000) })).toMatchObject({ valido: true });
    expect(await verificar(t, { ahora: new Date(AHORA.getTime() + 60_000) })).toEqual({ valido: false, motivo: "token_vencido" });
    expect(await verificar(t, { ahora: new Date(AHORA.getTime() + 3600_000) })).toEqual({ valido: false, motivo: "token_vencido" });
  });
  test("token de OTRO producto (aud distinto) rechazado", async () => {
    expect(await verificar(await firmar(par, { ahora: AHORA, aud: "otro-producto" }))).toEqual({ valido: false, motivo: "aud_invalido" });
  });
  test("emisor equivocado rechazado", async () => {
    expect(await verificar(await firmar(par, { ahora: AHORA, iss: "https://falso.test" }))).toEqual({ valido: false, motivo: "iss_invalido" });
  });
  test("typ distinto de at+jwt rechazado", async () => {
    expect(await verificar(await firmar(par, { ahora: AHORA, typ: "JWT" }))).toEqual({ valido: false, motivo: "typ_invalido" });
  });
  test("alg none y algoritmos de otra familia rechazados", async () => {
    const t = await firmar(par, { ahora: AHORA });
    const cuerpo = t.split(".")[1];
    const none = `${Buffer.from('{"alg":"none","typ":"at+jwt","kid":"kid-1"}').toString("base64url")}.${cuerpo}.`;
    expect(await verificar(none)).toEqual({ valido: false, motivo: "alg_invalido" });
    const hs = `${Buffer.from('{"alg":"HS256","typ":"at+jwt","kid":"kid-1"}').toString("base64url")}.${cuerpo}.${Buffer.from("firma").toString("base64url")}`;
    expect(await verificar(hs)).toEqual({ valido: false, motivo: "alg_invalido" });
  });
  test("firma de OTRA clave (aunque use el mismo kid) o payload alterado: rechazado", async () => {
    expect(await verificar(await firmar(otro, { ahora: AHORA }))).toEqual({ valido: false, motivo: "firma_invalida" });
    const t = await firmar(par, { ahora: AHORA });
    const [h, p, f] = t.split(".");
    const alterado = `${h}.${Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p!, "base64url").toString()), sub: "otra-persona" })).toString("base64url")}.${f}`;
    expect(await verificar(alterado)).toEqual({ valido: false, motivo: "firma_invalida" });
  });
  test("sin kid o con kid desconocido: clave_no_encontrada", async () => {
    expect(await verificar(await firmar(par, { ahora: AHORA, kid: null }))).toEqual({ valido: false, motivo: "clave_no_encontrada" });
    expect(await verificar(await firmar(par, { ahora: AHORA, kid: "kid-que-no-existe" }))).toEqual({ valido: false, motivo: "clave_no_encontrada" });
  });
  test("reclamos obligatorios ausentes (sub, jti, exp): rechazado", async () => {
    for (const falta of ["sub", "jti", "exp"]) expect((await verificar(await firmar(par, { ahora: AHORA, sin: [falta] }))).valido, falta).toBe(false);
  });
  test("basura y cadena vacía: rechazado sin lanzar excepciones", async () => {
    for (const t of ["", "abc", "a.b.c", "....", "eyJ.eyJ.x"]) expect((await verificar(t)).valido).toBe(false);
  });
});
