import { describe, expect, test } from "vitest";
import { aplicarCambio, minutosDeBloqueo, minutosRestantes, pinAcertado, registrarFallo } from "../src/dominio/index.ts";

const T = new Date("2026-11-15T12:00:00Z");

describe("bloqueo progresivo del PIN", () => {
  test("3 intentos libres; luego 1, 2, 4… minutos con tope de 60", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 9, 30].map(minutosDeBloqueo)).toEqual([0, 0, 0, 1, 2, 4, 8, 60, 60]);
  });
  test("registrarFallo cuenta y bloquea a partir del tercero", () => {
    let e = { fallosSeguidos: 0, bloqueadoHasta: null as Date | null };
    e = registrarFallo(e, T); e = registrarFallo(e, T);
    expect(e).toEqual({ fallosSeguidos: 2, bloqueadoHasta: null });
    e = registrarFallo(e, T);
    expect(e.bloqueadoHasta?.toISOString()).toBe("2026-11-15T12:01:00.000Z");
    e = registrarFallo(e, T);
    expect(e.bloqueadoHasta?.toISOString()).toBe("2026-11-15T12:02:00.000Z");
  });
  test("acertar el PIN reinicia el contador", () => expect(pinAcertado()).toEqual({ fallosSeguidos: 0, bloqueadoHasta: null }));
  test("minutos restantes redondea hacia arriba y nunca baja de 1", () => {
    expect(minutosRestantes(new Date(T.getTime() + 61_000), T)).toBe(2);
    expect(minutosRestantes(new Date(T.getTime() + 1), T)).toBe(1);
  });
});

describe("efecto de los eventos sobre la credencial", () => {
  const act = { estado: "ACTIVA" as const, versionSesion: 1 };
  test("suspender y revocar suben la versión de sesión; reactivar no", () => {
    const s = aplicarCambio(act, "concesion.suspendida");
    expect(s).toEqual({ estado: "SUSPENDIDA", versionSesion: 2 });
    expect(aplicarCambio(s, "concesion.reactivada")).toEqual({ estado: "ACTIVA", versionSesion: 2 });
    expect(aplicarCambio(s, "concesion.revocada")).toEqual({ estado: "REVOCADA", versionSesion: 3 });
  });
  test("REVOCADA es terminal: ningún evento (tardío o repetido) la resucita ni cambia la versión", () => {
    const r = { estado: "REVOCADA" as const, versionSesion: 5 };
    for (const t of ["concesion.suspendida", "concesion.reactivada", "concesion.revocada"] as const) expect(aplicarCambio(r, t)).toBe(r);
  });
  test("eventos repetidos son inofensivos", () => {
    const s = aplicarCambio(act, "concesion.suspendida");
    expect(aplicarCambio(s, "concesion.suspendida")).toEqual(s);
    expect(aplicarCambio(act, "concesion.reactivada")).toBe(act);
  });
});
