import { sql } from "drizzle-orm";
import {
  bigserial, boolean, check, index, integer, jsonb, pgSchema, primaryKey, text, timestamp, uniqueIndex, uuid,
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

// ───────── Módulo de ventas (0005_ventas.sql) ─────────

export const ventaFichas = gestion.table(
  "venta_fichas",
  {
    productoId: uuid("producto_id").primaryKey().references(() => productos.id),
    precioCentavos: integer("precio_centavos").notNull(),
    descripcion: text("descripcion").notNull().default(""),
    demoUrl: text("demo_url"),
    publicado: boolean("publicado").notNull().default(false),
    orden: integer("orden").notNull().default(0),
    maxPorPedido: integer("max_por_pedido").notNull().default(20),
  },
);

export const ventaMedios = gestion.table(
  "venta_medios",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productoId: uuid("producto_id").notNull().references(() => productos.id),
    tipo: text("tipo", { enum: ["imagen", "video"] }).notNull(),
    mime: text("mime").notNull(),
    claveArchivo: text("clave_archivo").notNull(),
    bytes: integer("bytes").notNull(),
    texto: text("texto"),
    orden: integer("orden").notNull().default(0),
  },
  (t) => [index("venta_medios_producto").on(t.productoId, t.orden)],
);

export const ventaConfig = gestion.table("venta_config", {
  id: integer("id").primaryKey(),
  nombre: text("nombre").notNull().default(""),
  rubro: text("rubro").notNull().default(""),
  descripcion: text("descripcion").notNull().default(""),
  horario: jsonb("horario"),
  ciudad: text("ciudad").notNull().default(""),
  sitioWeb: text("sitio_web").notNull().default(""),
  qrTitular: text("qr_titular").notNull().default(""),
  qrCuenta: text("qr_cuenta").notNull().default(""),
  qrBanco: text("qr_banco").notNull().default(""),
  qrClave: text("qr_clave"),
  qrMime: text("qr_mime"),
  qrVigenteHasta: text("qr_vigente_hasta"),
  trato: text("trato", { enum: ["usted", "tu"] }).notNull().default("usted"),
  actualizadoEn: timestamp("actualizado_en", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const ventaPoliticas = gestion.table("venta_politicas", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  titulo: text("titulo").notNull(),
  texto: text("texto").notNull(),
  estado: text("estado", { enum: ["borrador", "publicada"] }).notNull().default("borrador"),
  orden: integer("orden").notNull().default(0),
});

export const ventaClientes = gestion.table("venta_clientes", {
  id: uuid("id").primaryKey().defaultRandom(),
  canalIndice: text("canal_indice").notNull().unique(),
  canalCifrado: text("canal_cifrado").notNull(),
  nombreCifrado: text("nombre_cifrado"),
  creadoEn: creadoEn(),
  ultimoEn: timestamp("ultimo_en", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const ventaPedidos = gestion.table(
  "venta_pedidos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    codigo: text("codigo").notNull().unique(),
    clienteId: uuid("cliente_id").notNull().references(() => ventaClientes.id),
    pedidoEstado: text("pedido_estado", { enum: ["creado", "confirmado", "completado", "cancelado"] }).notNull().default("creado"),
    pagoEstado: text("pago_estado", { enum: ["pendiente", "por_validar", "pagado", "rechazado", "reembolsado"] }).notNull().default("pendiente"),
    totalCentavos: integer("total_centavos").notNull(),
    creadoEn: creadoEn(),
    pagadoEn: timestamp("pagado_en", { withTimezone: true, mode: "date" }),
    canceladoEn: timestamp("cancelado_en", { withTimezone: true, mode: "date" }),
  },
  (t) => [
    index("venta_pedidos_cliente").on(t.clienteId, t.creadoEn),
    index("venta_pedidos_pago").on(t.pagoEstado),
  ],
);

export const ventaItems = gestion.table(
  "venta_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    pedidoId: uuid("pedido_id").notNull().references(() => ventaPedidos.id),
    productoId: uuid("producto_id").notNull().references(() => productos.id),
    nombre: text("nombre").notNull(),
    cantidad: integer("cantidad").notNull(),
    precioCentavos: integer("precio_centavos").notNull(),
  },
  (t) => [uniqueIndex("venta_items_pedido_producto").on(t.pedidoId, t.productoId)],
);

export const ventaComprobantes = gestion.table(
  "venta_comprobantes",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    pedidoId: uuid("pedido_id").notNull().references(() => ventaPedidos.id),
    claveArchivo: text("clave_archivo").notNull(),
    mime: text("mime").notNull(),
    sha256: text("sha256").notNull(),
    estado: text("estado", { enum: ["por_validar", "aprobado", "rechazado"] }).notNull().default("por_validar"),
    datosLeidos: jsonb("datos_leidos"),
    nroOperacion: text("nro_operacion"),
    alertas: jsonb("alertas").notNull().default([]),
    revisadoPor: text("revisado_por"),
    revisadoEn: timestamp("revisado_en", { withTimezone: true, mode: "date" }),
    motivo: text("motivo"),
    creadoEn: creadoEn(),
  },
  (t) => [
    uniqueIndex("venta_comprobantes_op_aprobada").on(t.nroOperacion).where(sql`${t.estado} = 'aprobado' AND ${t.nroOperacion} IS NOT NULL`),
    uniqueIndex("venta_comprobantes_pedido_pendiente").on(t.pedidoId).where(sql`${t.estado} = 'por_validar'`),
  ],
);

export const ventaEntregas = gestion.table(
  "venta_entregas",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    pedidoId: uuid("pedido_id").notNull().references(() => ventaPedidos.id),
    itemId: uuid("item_id").notNull().references(() => ventaItems.id),
    unidad: integer("unidad").notNull(),
    concesionId: uuid("concesion_id").notNull().references(() => concesiones.id),
    secretoCifrado: text("secreto_cifrado"),
    estado: text("estado", { enum: ["lista", "enviada", "recibida", "anulada"] }).notNull().default("lista"),
    mensajeExternoId: text("mensaje_externo_id"),
    enviadaEn: timestamp("enviada_en", { withTimezone: true, mode: "date" }),
    recibidaEn: timestamp("recibida_en", { withTimezone: true, mode: "date" }),
    creadoEn: creadoEn(),
  },
  (t) => [
    uniqueIndex("venta_entregas_unidad_viva").on(t.itemId, t.unidad).where(sql`${t.estado} <> 'anulada'`),
    index("venta_entregas_pedido").on(t.pedidoId),
  ],
);

export const ventaMovimientos = gestion.table(
  "venta_movimientos",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    tipo: text("tipo", { enum: ["venta", "reembolso"] }).notNull(),
    pedidoId: uuid("pedido_id").notNull().references(() => ventaPedidos.id),
    montoCentavos: integer("monto_centavos").notNull(),
    metodo: text("metodo").notNull().default("qr"),
    registradoPor: text("registrado_por").notNull(),
    nota: text("nota"),
    en: timestamp("en", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("venta_movimientos_venta_unica").on(t.pedidoId).where(sql`${t.tipo} = 'venta'`)],
);

export const ventaReembolsos = gestion.table(
  "venta_reembolsos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    pedidoId: uuid("pedido_id").notNull().references(() => ventaPedidos.id),
    motivo: text("motivo").notNull(),
    estado: text("estado", { enum: ["solicitado", "aprobado", "rechazado"] }).notNull().default("solicitado"),
    montoCentavos: integer("monto_centavos"),
    resueltoPor: text("resuelto_por"),
    resueltoEn: timestamp("resuelto_en", { withTimezone: true, mode: "date" }),
    nota: text("nota"),
    creadoEn: creadoEn(),
  },
  (t) => [uniqueIndex("venta_reembolsos_solicitado_unico").on(t.pedidoId).where(sql`${t.estado} = 'solicitado'`)],
);

export const ventaReembolsoEntregas = gestion.table(
  "venta_reembolso_entregas",
  {
    reembolsoId: uuid("reembolso_id").notNull().references(() => ventaReembolsos.id),
    entregaId: uuid("entrega_id").notNull().references(() => ventaEntregas.id),
  },
  (t) => [primaryKey({ columns: [t.reembolsoId, t.entregaId] })],
);

export const ventaTareas = gestion.table("venta_tareas", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  clienteId: uuid("cliente_id").notNull().references(() => ventaClientes.id),
  pedidoId: uuid("pedido_id").references(() => ventaPedidos.id),
  resumen: text("resumen").notNull(),
  estado: text("estado", { enum: ["abierto", "atendido"] }).notNull().default("abierto"),
  atendidoPor: text("atendido_por"),
  creadoEn: creadoEn(),
});

export const conversacionesCanal = gestion.table("conversaciones_canal", {
  conversacionId: text("conversacion_id").primaryKey(),
  clienteId: uuid("cliente_id").notNull().references(() => ventaClientes.id),
  estado: text("estado", { enum: ["agente", "pide_persona", "tomada"] }).notNull().default("agente"),
  tomadaPor: text("tomada_por"),
  ultimoAutor: text("ultimo_autor").notNull().default("cliente"),
  vistaPrevia: text("vista_previa").notNull().default(""),
  ultimoEn: timestamp("ultimo_en", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  sinLeer: integer("sin_leer").notNull().default(0),
  motivo: text("motivo"),
});

export const avisosAgente = gestion.table(
  "avisos_agente",
  {
    id: text("id").primaryKey(),
    tipo: text("tipo").notNull(),
    pedidoCodigo: text("pedido_codigo"),
    clienteId: uuid("cliente_id").references(() => ventaClientes.id),
    datos: jsonb("datos").notNull().default({}),
    estado: text("estado", { enum: ["pendiente", "entregado", "fallido"] }).notNull().default("pendiente"),
    intentos: integer("intentos").notNull().default(0),
    proximoIntento: timestamp("proximo_intento", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    ultimoError: text("ultimo_error"),
    creadoEn: creadoEn(),
  },
  (t) => [index("avisos_agente_pendientes").on(t.proximoIntento).where(sql`${t.estado} = 'pendiente'`)],
);

export const idempotenciaAgente = gestion.table("idempotencia_agente", {
  clave: text("clave").primaryKey(),
  operacion: text("operacion").notNull(),
  hashCuerpo: text("hash_cuerpo").notNull(),
  estado: text("estado", { enum: ["en_curso", "hecho"] }).notNull(),
  http: integer("http"),
  respuesta: jsonb("respuesta"),
  creadoEn: creadoEn(),
});
