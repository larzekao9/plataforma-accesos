import { errorApp, EventoSchema, type Evento } from "@plataforma/contratos";
import type { ConfigGestion } from "../config/index.ts";
import type { Db, Ejecutor } from "../datos/conexion.ts";
import { outbox } from "../datos/esquema.ts";
import { puede, type Accion, type Actor, type Contexto } from "../dominio/index.ts";
import type { Generador } from "../seguridad/aleatorio.ts";

/**
 * Cáscara imperativa: aquí entran el reloj, el azar y la base de datos. Las reglas de negocio viven en
 * `dominio/` (funciones puras); cada caso de uso las llama dentro de UNA transacción.
 */
export interface Deps {
  readonly db: Db;
  readonly config: ConfigGestion;
  readonly reloj: () => Date;
  readonly gen: Generador;
  /** Costo de scrypt (solo las pruebas lo bajan). */
  readonly costoClave?: number;
}

/** Actor del sistema (p. ej. la confirmación que llega del validador). */
export const ACTOR_SISTEMA = { id: "validador", rol: "sistema" } as const;

export function exigir(actor: Actor, accion: Accion, ctx: Contexto = {}): void {
  if (!puede(actor, accion, ctx)) throw errorApp("sin_permiso");
}

/** ¿Error de unicidad de Postgres (23505)? Drizzle puede envolver el error original en `cause`. */
export function esViolacionUnica(e: unknown): boolean {
  const c = (x: unknown) => (typeof x === "object" && x !== null ? (x as { code?: string; cause?: unknown }) : {});
  return c(e).code === "23505" || c(c(e).cause).code === "23505";
}

/** Escribe un evento en el outbox (dentro de la transacción del cambio). Se valida con el contrato compartido. */
export async function encolarEvento(tx: Ejecutor, evento: Evento, concesionId: string | null): Promise<void> {
  const valido = EventoSchema.parse(evento);
  await tx.insert(outbox).values({
    tipo: valido.tipo, carga: valido, idempotencyKey: valido.idempotency_key, concesionId,
    // La hora la dicta el reloj inyectado (no now() de la base): así el worker y las pruebas comparten el mismo tiempo.
    creadoEn: new Date(valido.emitido_en), proximoIntento: new Date(valido.emitido_en),
  });
}

export const claveEvento = (tipo: string, concesionId: string, ahora: Date, sufijo: string): string =>
  `${tipo}:${concesionId}:${ahora.getTime()}-${sufijo}`;

/** Errores del dominio → errores unificados de la API. */
export function errorDeDominio(codigo: string): Error {
  switch (codigo) {
    case "ASIGNACION_NO_ACTIVA": return errorApp("asignacion_no_activa");
    case "ASIGNACION_VENCIDA": return errorApp("asignacion_vencida");
    case "CUPO_AGOTADO": return errorApp("cupo_agotado");
    case "TRANSICION_INVALIDA": return errorApp("transicion_invalida");
    case "CANTIDAD_INVALIDA": case "CUPO_INVALIDO": case "DIAS_INVALIDOS": return errorApp("entrada", codigo);
    case "NO_EXISTE": return errorApp("no_encontrado");
    default: return errorApp("conflicto", codigo);
  }
}
