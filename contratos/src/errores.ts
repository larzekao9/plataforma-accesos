import { z } from "zod";

/**
 * Error de aplicación único (mismo patrón que `ErrorApp` de microcurso). Lleva el código que ve el cliente,
 * el estado HTTP y, si corresponde, un mensaje legible. Nunca incluye trazas ni datos internos.
 */
export class ErrorApp extends Error {
  constructor(
    readonly codigo: string,
    readonly estado: number,
    /** `undefined`: la respuesta no lleva `mensaje`. */
    readonly mensaje?: string | null,
  ) {
    super(codigo);
    this.name = "ErrorApp";
  }

  cuerpo(): CuerpoError {
    return this.mensaje === undefined ? { error: this.codigo } : { error: this.codigo, mensaje: this.mensaje };
  }
}

/** Forma única de toda respuesta de error de la plataforma. */
export const CuerpoErrorSchema = z.object({
  error: z.string().min(1),
  mensaje: z.string().nullable().optional(),
  /** Id de la petición, para cruzar con los logs. */
  id_peticion: z.string().optional(),
});
export type CuerpoError = z.infer<typeof CuerpoErrorSchema>;

/** Códigos conocidos y su estado HTTP. Fuente única para ambos servicios. */
export const ERRORES = {
  entrada: 400,
  sesion: 401,
  credenciales: 401,
  firma_invalida: 401,
  api_key: 401,
  sin_permiso: 403,
  no_encontrado: 404,
  conflicto: 409,
  cupo_agotado: 409,
  asignacion_no_activa: 409,
  asignacion_vencida: 409,
  transicion_invalida: 409,
  evento_repetido: 409,
  ya_emitida: 409,
  usuario_ocupado: 409,
  bloqueado: 429,
  demasiadas_peticiones: 429,
  interno: 500,
  no_disponible: 503,
} as const;
export type CodigoError = keyof typeof ERRORES;

export const errorApp = (codigo: CodigoError, mensaje?: string | null): ErrorApp =>
  new ErrorApp(codigo, ERRORES[codigo], mensaje);

/** Convierte cualquier error en `{ estado, cuerpo }`. Lo que no es `ErrorApp` es 500 "interno" sin detalles. */
export function aRespuestaError(e: unknown): { estado: number; cuerpo: CuerpoError } {
  if (e instanceof ErrorApp) return { estado: e.estado, cuerpo: e.cuerpo() };
  return { estado: 500, cuerpo: { error: "interno" } };
}
