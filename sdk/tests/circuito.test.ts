import { describe, expect, test } from "vitest";
import { crearCircuito } from "../src/circuito.ts";

function hacerCircuito(opts: { ahora: () => Date; umbralFallos?: number; tiempoAbiertoSegundos?: number }) {
  return crearCircuito({ ahora: opts.ahora, umbralFallos: opts.umbralFallos, tiempoAbiertoSegundos: opts.tiempoAbiertoSegundos });
}

describe("circuito", () => {
  test("empieza cerrado y permite ejecutar", () => {
    const c = hacerCircuito({ ahora: () => new Date("2026-01-01T00:00:00Z") });
    expect(c.leer()).toBe("cerrado");
    expect(c.puedeEjecutar()).toBe(true);
  });

  test("tras N fallos se abre y rechaza ejecución", () => {
    const t0 = new Date("2026-01-01T00:00:00Z");
    const ahora = t0.getTime();
    const c = hacerCircuito({ ahora: () => new Date(ahora), umbralFallos: 3 });
    expect(c.puedeEjecutar()).toBe(true);
    c.registrarFallo(); c.registrarFallo();
    expect(c.leer()).toBe("cerrado");
    expect(c.puedeEjecutar()).toBe(true);
    c.registrarFallo(); // 3o fallo → abierto
    expect(c.leer()).toBe("abierto");
    expect(c.puedeEjecutar()).toBe(false);
  });

  test("mientras está abierto no se ejecuta; tras el tiempo se pasa a medio_abierto y deja pasar una vez", () => {
    let ahora = new Date("2026-01-01T00:00:00Z").getTime();
    const c = hacerCircuito({ ahora: () => new Date(ahora), umbralFallos: 1, tiempoAbiertoSegundos: 60 });
    c.registrarFallo(); // abierto hasta +60s
    expect(c.leer()).toBe("abierto");
    expect(c.puedeEjecutar()).toBe(false);

    // +30s: sigue abierto
    ahora += 30_000;
    expect(c.leer()).toBe("abierto");
    expect(c.puedeEjecutar()).toBe(false);

    // +61s: medio_abierto, permite una ejecución
    ahora += 31_000;
    expect(c.leer()).toBe("medio_abierto");
    expect(c.puedeEjecutar()).toBe(true);
    c.consumirIntentoMedioAbierto();
    expect(c.puedeEjecutar()).toBe(false); // ya se consumió el intento
  });

  test("un éxito en medio_abierto cierra el circuito", () => {
    let ahora = new Date("2026-01-01T00:00:00Z").getTime();
    const c = hacerCircuito({ ahora: () => new Date(ahora), umbralFallos: 1, tiempoAbiertoSegundos: 60 });
    c.registrarFallo();
    ahora += 61_000;
    expect(c.puedeEjecutar()).toBe(true);
    c.registrarExito();
    expect(c.leer()).toBe("cerrado");
    expect(c.puedeEjecutar()).toBe(true);
  });

  test("un fallo en medio_abierto vuelve a abrir", () => {
    let ahora = new Date("2026-01-01T00:00:00Z").getTime();
    const c = hacerCircuito({ ahora: () => new Date(ahora), umbralFallos: 1, tiempoAbiertoSegundos: 60 });
    c.registrarFallo();
    ahora += 61_000;
    c.consumirIntentoMedioAbierto();
    c.registrarFallo();
    expect(c.leer()).toBe("abierto");
    expect(c.puedeEjecutar()).toBe(false);
  });

  test("los contadores se resetean al cerrar", () => {
    let ahora = new Date("2026-01-01T00:00:00Z").getTime();
    const c = hacerCircuito({ ahora: () => new Date(ahora), umbralFallos: 2 });
    c.registrarFallo();
    c.registrarFallo(); // abierto
    expect(c.leer()).toBe("abierto");
    ahora += 61_000;
    expect(c.puedeEjecutar()).toBe(true); // medio_abierto
    c.registrarExito(); // cierra
    expect(c.leer()).toBe("cerrado");
    // tras cerrar, se necesitan 2 fallos de nuevo
    c.registrarFallo();
    expect(c.leer()).toBe("cerrado");
  });
});
