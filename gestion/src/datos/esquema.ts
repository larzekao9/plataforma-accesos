import { sql } from "drizzle-orm";
import {
  bigserial, check, index, integer, jsonb, pgSchema, text, timestamp, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";

/**
 * Esquema Drizzle de "gestion". La REFERENCIA son las migraciones SQL (`gestion/migraciones/*.sql`);
 * `tests/esquema-sql.test.ts` falla si este archivo se desvía de ellas.
 */
export const gestion = pgSchema("gestion");

const creadoEn = () => timestamp("creado_en", { withTimezone: true, mode: "date" }).notNull().defaultNow();

export const productos = gestion.table("productos", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  nombre: text("nombre").notNull(),
  tipo: text("tipo", { enum: ["curso", "html", "externo"] }).notNull(),
  modoValidacion: text("modo_validacion", { enum: ["jwt", "api", "proxy"] }).notNull(),
  origen: text("origen").notNull(),
  vigenciaTipo: text("vigencia_tipo", { enum: ["vitalicia", "dias"] }).notNull().default("vitalicia"),
  vigenciaDias: integer("vigencia_dias"),
  ttlTokenSegundos: integer("ttl_token_segundos").notNull().default(900),
  estado: text("estado", { enum: ["ACTIVO", "PAUSADO", "ARCHIVADO"] }).notNull().default("ACTIVO"),
  /** Dónde se pide el PIN: la pantalla de la plataforma ("portal") o la del propio producto ("producto"). */
  pinEn: text("pin_en", { enum: ["portal", "producto"] }).notNull().default("portal"),
  /** Base del enlace cuando el PIN se pide en el producto (ej. https://micurso.com/acceso). */
  urlEnlace: text("url_enlace"),
  creadoEn: creadoEn(),
}, (t) => [check("enlace_coherente", sql`${t.pinEn} = 'portal' OR ${t.urlEnlace} IS NOT NULL`)]);

export const vendedores = gestion.table("vendedores", {
  id: uuid("id").primaryKey().defaultRandom(),
  usuario: text("usuario").notNull().unique(),
  nombre: text("nombre").notNull(),
  hashClave: text("hash_clave").notNull(),
  estado: text("estado", { enum: ["ACTIVO", "SUSPENDIDO"] }).notNull().default("ACTIVO"),
  creadoEn: creadoEn(),
});

export const asignaciones = gestion.table(
  "asignaciones",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productoId: uuid("producto_id").notNull().references(() => productos.id),
    vendedorId: uuid("vendedor_id").notNull().references(() => vendedores.id),
    cupoTotal: integer("cupo_total").notNull(),
    cupoUsado: integer("cupo_usado").notNull().default(0),
    vence: timestamp("vence", { withTimezone: true, mode: "date" }),
    estado: text("estado", { enum: ["ACTIVA", "SUSPENDIDA", "RETIRADA"] }).notNull().default("ACTIVA"),
    otorgadaPor: text("otorgada_por").notNull(),
    motivo: text("motivo"),
    creadoEn: creadoEn(),
  },
  (t) => [
    check("cupo_no_excedido", sql`${t.cupoUsado} <= ${t.cupoTotal}`),
    uniqueIndex("asignacion_viva_unica").on(t.productoId, t.vendedorId).where(sql`${t.estado} <> 'RETIRADA'`),
  ],
);

export const administradores = gestion.table("administradores", {
  id: uuid("id").primaryKey().defaultRandom(),
  usuario: text("usuario").notNull().unique(),
  nombre: text("nombre").notNull(),
  hashClave: text("hash_clave").notNull(),
  estado: text("estado", { enum: ["ACTIVO", "SUSPENDIDO"] }).notNull().default("ACTIVO"),
  creadoEn: creadoEn(),
});

export const intentosLogin = gestion.table("intentos_login", {
  usuario: text("usuario").primaryKey(),
  fallosSeguidos: integer("fallos_seguidos").notNull().default(0),
  bloqueadoHasta: timestamp("bloqueado_hasta", { withTimezone: true, mode: "date" }),
  actualizadoEn: timestamp("actualizado_en", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const concesiones = gestion.table(
  "concesiones",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    asignacionId: uuid("asignacion_id").notNull().references(() => asignaciones.id),
    productoId: uuid("producto_id").notNull().references(() => productos.id),
    titularCifrado: text("titular_cifrado"),
    titularIndice: text("titular_indice"),
    estado: text("estado", { enum: ["ACTIVANDO", "ACTIVA", "SUSPENDIDA", "VENCIDA", "REVOCADA"] }).notNull().default("ACTIVANDO"),
    vence: timestamp("vence", { withTimezone: true, mode: "date" }),
    emitidaPor: text("emitida_por").notNull(),
    claveIdempotencia: text("clave_idempotencia"),
    creadoEn: creadoEn(),
    actualizadoEn: timestamp("actualizado_en", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    index("concesiones_producto_estado").on(t.productoId, t.estado),
    index("concesiones_titular").on(t.titularIndice),
    uniqueIndex("concesiones_idempotencia").on(t.emitidaPor, t.claveIdempotencia).where(sql`${t.claveIdempotencia} IS NOT NULL`),
  ],
);

export const auditoria = gestion.table("auditoria", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  actorId: text("actor_id").notNull(),
  actorRol: text("actor_rol").notNull(),
  accion: text("accion").notNull(),
  objetoTipo: text("objeto_tipo").notNull(),
  objetoId: text("objeto_id").notNull(),
  antes: jsonb("antes"),
  despues: jsonb("despues"),
  hashPrev: text("hash_prev").notNull(),
  hash: text("hash").notNull(),
  en: timestamp("en", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const limitesRitmo = gestion.table("limites_ritmo", {
  claveHash: text("clave_hash").primaryKey(),
  ventanaInicio: timestamp("ventana_inicio", { withTimezone: true, mode: "date" }).notNull(),
  contador: integer("contador").notNull(),
  expiraEn: timestamp("expira_en", { withTimezone: true, mode: "date" }).notNull(),
}, (t) => [index("limites_ritmo_expira").on(t.expiraEn)]);

export const outbox = gestion.table(
  "outbox",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tipo: text("tipo").notNull(),
    carga: jsonb("carga").notNull(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    creadoEn: creadoEn(),
    entregadoEn: timestamp("entregado_en", { withTimezone: true, mode: "date" }),
    intentos: integer("intentos").notNull().default(0),
    proximoIntento: timestamp("proximo_intento", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    concesionId: uuid("concesion_id"),
    ultimoError: text("ultimo_error"),
  },
  (t) => [
    index("outbox_pendientes").on(t.proximoIntento).where(sql`${t.entregadoEn} IS NULL`),
    index("outbox_concesion").on(t.concesionId),
  ],
);
