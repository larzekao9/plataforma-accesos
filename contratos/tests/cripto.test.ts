import { describe, expect, test } from "vitest";
import { firmarEntrega, hashPin, hashToken, hexIguales, verificarEntrega } from "../src/index.ts";

describe("hashes", () => {
  test("hashToken es SHA-256 hexadecimal determinista", () => {
    expect(hashToken("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
  test("hashPin depende del secreto, de la concesión y del PIN", () => {
    const base = hashPin("s1", "c1", "123456");
    expect(hashPin("s1", "c1", "123456")).toBe(base);
    for (const otro of [hashPin("s2", "c1", "123456"), hashPin("s1", "c2", "123456"), hashPin("s1", "c1", "123457")]) expect(otro).not.toBe(base);
    expect(base).toMatch(/^[0-9a-f]{64}$/);
  });
  test("hexIguales compara sin fallar con largos distintos", () => {
    expect(hexIguales("aa", "aa")).toBe(true);
    expect(hexIguales("aa", "aaa")).toBe(false);
  });
});

describe("entregas firmadas (anti-repetición)", () => {
  const secreto = "secreto-de-prueba";
  const cuerpo = '{"x":1}';
  const ahora = 1_800_000_000;
  const firma = firmarEntrega(secreto, ahora, cuerpo);
  const v = (o: Partial<Parameters<typeof verificarEntrega>[0]> = {}) =>
    verificarEntrega({ secreto, firma, marca: String(ahora), cuerpo, ahoraSegundos: ahora, ...o });

  test("válida", () => expect(v()).toBe("ok"));
  test("cuerpo alterado", () => expect(v({ cuerpo: '{"x":2}' })).toBe("firma_invalida"));
  test("secreto distinto", () => expect(v({ secreto: "otro" })).toBe("firma_invalida"));
  test("marca alterada (la marca va dentro de lo firmado)", () => expect(v({ marca: String(ahora + 1) })).toBe("firma_invalida"));
  test("sin firma o sin marca", () => {
    expect(v({ firma: null })).toBe("firma_invalida");
    expect(v({ marca: undefined })).toBe("marca_invalida");
    expect(v({ marca: "abc" })).toBe("marca_invalida");
  });
  test("repetición tardía: fuera de la tolerancia (pasado y futuro)", () => {
    expect(v({ ahoraSegundos: ahora + 301 })).toBe("marca_fuera_de_tolerancia");
    expect(v({ ahoraSegundos: ahora - 301 })).toBe("marca_fuera_de_tolerancia");
    expect(v({ ahoraSegundos: ahora + 300 })).toBe("ok");
  });
});
