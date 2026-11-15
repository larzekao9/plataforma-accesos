import { describe, expect, test } from "vitest";
import { motivoDeRechazo, puedeEmitirToken, type CredencialVista } from "../src/dominio/index.ts";

const AHORA = new Date("2026-11-15T12:00:00Z");
const ok: CredencialVista = { estado: "ACTIVA", vence: null, bloqueadoHasta: null };

describe("credencial: ¿puede recibir un token?", () => {
  test("activa, sin vencimiento y sin bloqueo: sí", () => expect(puedeEmitirToken(ok, AHORA)).toBe(true));
  test("suspendida y revocada: no", () => {
    expect(motivoDeRechazo({ ...ok, estado: "SUSPENDIDA" }, AHORA)).toBe("suspendido");
    expect(motivoDeRechazo({ ...ok, estado: "REVOCADA" }, AHORA)).toBe("revocado");
  });
  test("vencida justo en el instante de vencimiento", () => {
    expect(motivoDeRechazo({ ...ok, vence: AHORA }, AHORA)).toBe("vencido");
    expect(motivoDeRechazo({ ...ok, vence: new Date(AHORA.getTime() + 1) }, AHORA)).toBeNull();
  });
  test("bloqueo de PIN activo hasta una hora futura", () => {
    expect(motivoDeRechazo({ ...ok, bloqueadoHasta: new Date(AHORA.getTime() + 1000) }, AHORA)).toBe("bloqueado");
    expect(motivoDeRechazo({ ...ok, bloqueadoHasta: AHORA }, AHORA)).toBeNull();
  });
  test("revocada pesa más que bloqueada o vencida", () => {
    const c = { estado: "REVOCADA" as const, vence: new Date(0), bloqueadoHasta: new Date(AHORA.getTime() + 1000) };
    expect(motivoDeRechazo(c, AHORA)).toBe("revocado");
  });
});
