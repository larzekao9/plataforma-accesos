import { z } from "zod";
import { FechaIsoSchema, HashHexSchema, IdSchema, SlugSchema, TtlTokenSchema } from "./comun.ts";

/**
 * Eventos del outbox: `gestion` los emite y el `validador` los aplica de forma idempotente.
 * Solo viajan HASHES (nunca token ni PIN en claro) e ids opacos (nunca datos personales).
 */
export const TIPOS_EVENTO = [
  "credencial.emitida",
  "concesion.suspendida",
  "concesion.reactivada",
  "concesion.revocada",
] as const;
export type TipoEvento = (typeof TIPOS_EVENTO)[number];

const base = {
  /** Identifica el evento: el receptor lo guarda en `eventos_aplicados` para no aplicarlo dos veces. */
  idempotency_key: z.string().min(8).max(200),
  emitido_en: FechaIsoSchema,
};

export const CredencialEmitidaSchema = z.object({
  ...base,
  tipo: z.literal("credencial.emitida"),
  carga: z.object({
    concesion_id: IdSchema,
    producto_slug: SlugSchema,
    hash_token: HashHexSchema,
    hash_pin: HashHexSchema,
    /** null = de por vida. */
    vence: FechaIsoSchema.nullable(),
    ttl_token_segundos: TtlTokenSchema,
  }),
});

const cargaCambioDeEstado = z.object({
  concesion_id: IdSchema,
  /** Id opaco de quien actuó (administrador o vendedor). */
  actor_id: z.string().min(1).max(100),
  motivo: z.string().max(500).nullable().optional(),
});

export const ConcesionSuspendidaSchema = z.object({ ...base, tipo: z.literal("concesion.suspendida"), carga: cargaCambioDeEstado });
export const ConcesionReactivadaSchema = z.object({ ...base, tipo: z.literal("concesion.reactivada"), carga: cargaCambioDeEstado });
export const ConcesionRevocadaSchema = z.object({ ...base, tipo: z.literal("concesion.revocada"), carga: cargaCambioDeEstado });

export const EventoSchema = z.discriminatedUnion("tipo", [
  CredencialEmitidaSchema,
  ConcesionSuspendidaSchema,
  ConcesionReactivadaSchema,
  ConcesionRevocadaSchema,
]);
export type Evento = z.infer<typeof EventoSchema>;
export type EventoDe<T extends TipoEvento> = Extract<Evento, { tipo: T }>;

/**
 * Cabeceras de la entrega firmada (HMAC-SHA-256 sobre `${marca}.${cuerpo}`).
 * El receptor rechaza marcas fuera de la tolerancia (anti-repetición) y firmas inválidas.
 */
export const CABECERAS_EVENTO = {
  firma: "x-plataforma-firma",
  marcaTiempo: "x-plataforma-marca",
  idempotencia: "x-plataforma-idempotencia",
} as const;
/** Tolerancia por defecto de la marca de tiempo del webhook, en segundos. */
export const TOLERANCIA_MARCA_SEGUNDOS = 300;
