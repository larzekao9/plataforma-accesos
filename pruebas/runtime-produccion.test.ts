import { describe, it, expect, vi } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cargarEntornoLocal, ejecutarBucle, claveDesdeEntrada } from "../scripts/runtime-produccion.ts";

describe("runtime de Ubuntu", () => {
  it("admite entorno inyectado sin archivo y no carga archivos en producción", () => {
    const dir = mkdtempSync(join(tmpdir(), "plataforma-env-"));
    const ruta = join(dir, ".env.local");
    try {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("PRUEBA_RUNTIME_UBUNTU", undefined);
      writeFileSync(ruta, "PRUEBA_RUNTIME_UBUNTU=local\n");
      cargarEntornoLocal(ruta);
      expect(process.env.PRUEBA_RUNTIME_UBUNTU).toBeUndefined();
      vi.stubEnv("NODE_ENV", "test");
      cargarEntornoLocal(join(dir, "ausente"));
      cargarEntornoLocal(ruta);
      expect(process.env.PRUEBA_RUNTIME_UBUNTU).toBe("local");
    } finally {
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("conserva el entorno inyectado en desarrollo", () => {
    const dir = mkdtempSync(join(tmpdir(), "plataforma-env-"));
    try {
      vi.stubEnv("NODE_ENV", "test");
      vi.stubEnv("PRUEBA_RUNTIME_UBUNTU", "inyectado");
      const ruta = join(dir, ".env.local");
      writeFileSync(ruta, "PRUEBA_RUNTIME_UBUNTU=local\n");
      cargarEntornoLocal(ruta);
      expect(process.env.PRUEBA_RUNTIME_UBUNTU).toBe("inyectado");
    } finally {
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("valida contraseña de stdin sin alterar espacios", () => {
    expect(claveDesdeEntrada("  clave-segura  \r\n")).toBe("  clave-segura  ");
    expect(() => claveDesdeEntrada("corta\n")).toThrow();
    expect(() => claveDesdeEntrada("clave-segura\notra")).toThrow();
  });

  it("termina la pasada actual antes de cerrar y no inicia otra", async () => {
    const control = new AbortController();
    const orden: string[] = [];
    let terminar!: () => void;
    const pendiente = new Promise<void>(resolve => { terminar = resolve; });
    const pasar = vi.fn(async () => { orden.push("inicio"); await pendiente; orden.push("fin"); });
    const cerrar = vi.fn(async () => { orden.push("cierre"); });
    const tarea = ejecutarBucle({ pasar, cerrar, signal: control.signal });
    control.abort();
    expect(cerrar).not.toHaveBeenCalled();
    terminar();
    await tarea;
    expect(pasar).toHaveBeenCalledTimes(1);
    expect(orden).toEqual(["inicio", "fin", "cierre"]);
  });

  it("interrumpe la espera entre pasadas", async () => {
    const control = new AbortController();
    const pasar = vi.fn(async () => 1);
    const cerrar = vi.fn(async () => {});
    const tarea = ejecutarBucle({ pasar, cerrar, signal: control.signal, intervaloMs: 60000 });
    await Promise.resolve();
    control.abort();
    await tarea;
    expect(pasar).toHaveBeenCalledTimes(1);
    expect(cerrar).toHaveBeenCalledTimes(1);
  });

  it("cierra el pool incluso si falla una pasada", async () => {
    const cerrar = vi.fn(async () => {});
    await expect(ejecutarBucle({
      pasar: async () => { throw new Error("fallo"); }, cerrar, signal: new AbortController().signal,
    })).rejects.toThrow("fallo");
    expect(cerrar).toHaveBeenCalledTimes(1);
  });

  it("una sola pasada entrega el resumen y cierra", async () => {
    const pasar = vi.fn(async () => 1);
    const cerrar = vi.fn(async () => {});
    const resultado = vi.fn();
    await ejecutarBucle({ pasar, cerrar, resultado, unaVez: true, signal: new AbortController().signal });
    expect(pasar).toHaveBeenCalledTimes(1);
    expect(resultado).toHaveBeenCalledWith(1);
    expect(cerrar).toHaveBeenCalledTimes(1);
  });
});
