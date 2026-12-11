import { createHmac } from "node:crypto";

/** Ventana fija de límite de ritmo. */
export interface ReglaRitmo { readonly max: number; readonly ventanaSegundos: number }

export interface ResultadoPersistenciaRitmo {
  readonly contador: number;
  /** Segundos restantes de la ventana, calculados con el reloj de PostgreSQL. */
  readonly esperaSegundos: number;
}

export type PersistirRitmo = (
  claveHash: string,
  ventanaSegundos: number,
) => Promise<ResultadoPersistenciaRitmo>;

/** El almacenamiento compartido decide el contador; no hay estado local por instancia. */
export interface Limitador {
  /** Devuelve los segundos a esperar si se superó el límite, o 0 si la petición cabe. */
  consumir(clave: string, regla: ReglaRitmo): Promise<number>;
}

/** Separa el almacenamiento del algoritmo y evita guardar IP/ruta en claro en la base. */
export function crearLimitador(persistir: PersistirRitmo, secreto: string): Limitador {
  if (secreto.length < 32) throw new Error("El secreto del limitador debe tener al menos 32 caracteres");
  return {
    async consumir(clave, regla) {
      // Dominio separado: el mismo secreto de PIN no revela hashes de PIN ni almacena la IP original.
      const claveHash = createHmac("sha256", secreto)
        .update("plataforma:limite-ritmo:v1\\0")
        .update(clave)
        .digest("hex");
      try {
        const resultado = await persistir(claveHash, regla.ventanaSegundos);
        return resultado.contador > regla.max ? Math.max(1, resultado.esperaSegundos) : 0;
      } catch (causa) {
        throw new ErrorLimitadorNoDisponible(causa);
      }
    },
  };
}

/** Error interno: los handlers lo registran y responden 503 sin filtrar detalles de la base. */
export class ErrorLimitadorNoDisponible extends Error {
  constructor(readonly causa: unknown) {
    super("No se pudo consultar el limitador distribuido");
    this.name = "ErrorLimitadorNoDisponible";
  }
}

/**
 * IP del cliente tras el proxy inverso de confianza. En Ubuntu, el proxy debe sobrescribir
 * X-Forwarded-For y X-Real-IP con la IP observada; nunca debe aceptar esos valores del cliente.
 */
export const ipDe = (req: Request): string =>
  req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
  req.headers.get("x-real-ip") ||
  "desconocida";
