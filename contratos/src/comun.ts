import { z } from "zod";

export const IdSchema = z.uuid();
export const SlugSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug inválido").min(2).max(60);

/** Límites del TTL del token de acceso (segundos). Por defecto 900. */
export const TTL_TOKEN = { minimo: 60, maximo: 86_400, porDefecto: 900 } as const;
export const TtlTokenSchema = z.number().int().min(TTL_TOKEN.minimo).max(TTL_TOKEN.maximo);

/** Fecha ISO 8601 con zona (lo que viaja entre servicios). */
export const FechaIsoSchema = z.iso.datetime({ offset: true });

/** Hash en hexadecimal de 256 bits (SHA-256 / HMAC-SHA-256). Nunca el valor en claro. */
export const HashHexSchema = z.string().regex(/^[0-9a-f]{64}$/, "hash inválido");

export const PoliticaVigenciaSchema = z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("vitalicia") }),
  z.object({ tipo: z.literal("dias"), dias: z.number().int().positive().max(36_500) }),
]);
export type PoliticaVigenciaDto = z.infer<typeof PoliticaVigenciaSchema>;
