import { loadEnvFile } from "node:process";
import { setTimeout as esperar } from "node:timers/promises";

/** Producción usa exclusivamente el entorno inyectado; desarrollo admite un archivo opcional. */
export function cargarEntornoLocal(ruta: string): void {
  if (process.env.NODE_ENV === "production") return;
  try {
    loadEnvFile(ruta);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

/** Una señal detiene nuevas pasadas, interrumpe la espera y deja terminar la pasada en curso. */
export async function ejecutarBucle<T>(opciones: {
  pasar: () => Promise<T>;
  cerrar: () => Promise<void>;
  signal: AbortSignal;
  unaVez?: boolean;
  intervaloMs?: number;
  resultado?: (valor: T) => void;
}): Promise<void> {
  try {
    while (!opciones.signal.aborted) {
      const resultado = await opciones.pasar();
      opciones.resultado?.(resultado);
      if (opciones.unaVez || opciones.signal.aborted) break;
      try {
        await esperar(opciones.intervaloMs ?? 3000, undefined, { signal: opciones.signal });
      } catch (error) {
        if (!opciones.signal.aborted) throw error;
      }
    }
  } finally {
    await opciones.cerrar();
  }
}

/** Entrada por stdin: se elimina únicamente el salto final del transporte. */
export function claveDesdeEntrada(entrada: string): string {
  const clave = entrada.replace(/\r?\n$/, "");
  if (clave.length < 10 || /[\r\n\0]/.test(clave)) {
    throw new Error("La contraseña debe tener al menos 10 caracteres y ocupar una sola línea");
  }
  return clave;
}
