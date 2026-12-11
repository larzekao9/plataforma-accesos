import { sql } from "drizzle-orm";
import { index, integer, jsonb, pgSchema, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

/**
 * Esquema Drizzle de "validacion". La REFERENCIA son las migraciones SQL (`validador/migraciones/*.sql`);
 * `tests/esquema-sql.test.ts` falla si este archivo se desvía de ellas.
 */
export const validacion = pgSchema("validacion");

export const credenciales = validacion.table(
  "credenciales",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    concesionId: uuid("concesion_id").notNull().unique(),
    productoSlug: text("producto_slug").notNull(),
    hashToken: text("hash_token").notNull().unique(),
    hashPin: text("hash_pin").notNull(),
    estado: text("estado", { enum: ["ACTIVA", "SUSPENDIDA", "REVOCADA"] }).notNull().default("ACTIVA"),
    vence: timestamp("vence", { withTimezone: true, mode: "date" }),
    ttlTokenSegundos: integer("ttl_token_segundos").notNull().default(900),
    productoOrigen: text("producto_origen").notNull().default(""),
    versionSesion: integer("version_sesion").notNull().default(1),
    pinFallosSeguidos: integer("pin_fallos_seguidos").notNull().default(0),
    bloqueadoHasta: timestamp("bloqueado_hasta", { withTimezone: true, mode: "date" }),
    creadoEn: timestamp("creado_en", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    actualizadoEn: timestamp("actualizado_en", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [index("credenciales_producto").on(t.productoSlug)],
);

export const clavesFirma = validacion.table(
  "claves_firma",
  {
    kid: text("kid").primaryKey(),
    algoritmo: text("algoritmo", { enum: ["EdDSA", "ES256"] }).notNull(),
    publica: jsonb("publica").notNull(),
    privadaCifrada: text("privada_cifrada").notNull(),
    estado: text("estado", { enum: ["ACTIVA", "RETIRANDO", "RETIRADA"] }).notNull().default("ACTIVA"),
    creadaEn: timestamp("creada_en", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    retirandoDesde: timestamp("retirando_desde", { withTimezone: true, mode: "date" }),
  },
  (t) => [uniqueIndex("una_clave_activa").on(t.estado).where(sql`${t.estado} = 'ACTIVA'`)],
);

export const apiKeysProducto = validacion.table("api_keys_producto", {
  id: uuid("id").primaryKey().defaultRandom(),
  productoSlug: text("producto_slug").notNull(),
  hash: text("hash").notNull().unique(),
  estado: text("estado", { enum: ["ACTIVA", "REVOCADA"] }).notNull().default("ACTIVA"),
  ultimoUso: timestamp("ultimo_uso", { withTimezone: true, mode: "date" }),
  creadaEn: timestamp("creada_en", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const limitesRitmo = validacion.table("limites_ritmo", {
  claveHash: text("clave_hash").primaryKey(),
  ventanaInicio: timestamp("ventana_inicio", { withTimezone: true, mode: "date" }).notNull(),
  contador: integer("contador").notNull(),
  expiraEn: timestamp("expira_en", { withTimezone: true, mode: "date" }).notNull(),
}, (t) => [index("limites_ritmo_expira").on(t.expiraEn)]);

export const eventosAplicados = validacion.table("eventos_aplicados", {
  idempotencyKey: text("idempotency_key").primaryKey(),
  tipo: text("tipo").notNull(),
  aplicadoEn: timestamp("aplicado_en", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  confirmadoEn: timestamp("confirmado_en", { withTimezone: true, mode: "date" }),
});
