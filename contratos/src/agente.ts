import { z } from "zod";

/** Códigos de error del contrato del agente (coinciden con `Codigo` en `agente-ventas/src/nova/arm/schemas.py`). */
export const CODIGOS_ERROR_AGENTE = [
  "no_autorizado",
  "credencial_no_corresponde",
  "operacion_no_encontrada",
  "tenant_invalido",
  "json_invalido",
  "entrada_invalida",
  "idempotency_key_requerida",
  "idempotency_conflicto_parametros",
  "idempotency_en_curso",
  "limite_tasa_excedido",
  "stock_insuficiente",
  "pedido_invalido",
  "pedido_no_existe",
  "pedido_no_elegible",
  "ya_pagado",
  "ya_despachado",
  "ya_cancelado",
  "ya_registrado",
  "sin_pedido_por_pagar",
  "comprobante_ambiguo",
  "demasiados_comprobantes",
  "imagen_invalida",
  "sin_pedido_pagado",
  "requiere_persona",
  "items_invalidos",
  "cantidad_excedida",
  "pago_en_revision",
  "error_interno",
] as const;

export type CodigoErrorAgente = (typeof CODIGOS_ERROR_AGENTE)[number];

export class ErrorAgente extends Error {
  constructor(
    readonly estado: number,
    readonly codigo: CodigoErrorAgente,
    readonly mensaje: string,
    readonly detalles?: Record<string, unknown>,
  ) {
    super(mensaje);
  }
}

export const ErrorAgenteSchema = z.strictObject({
  codigo: z.enum(CODIGOS_ERROR_AGENTE),
  error: z.string(),
  detalles: z.record(z.string(), z.unknown()).nullable().optional(),
});

export const OPERACIONES_ESCRITURA_AGENTE: ReadonlySet<string> = new Set([
  "crearPedido",
  "modificarPedido",
  "registrarComprobante",
  "cancelarPedido",
  "solicitarDevolucion",
  "pedirPersona",
  "avisarConversacion",
  "confirmarEntrega",
]);

const ItemEntrada = z.strictObject({
  productoId: z.string().min(1),
  cantidad: z.number().int().min(1).max(10_000),
});

const OfertaLinea = z.strictObject({
  id: z.number().int(),
  nombre: z.string(),
  etiqueta: z.string(),
});

const LineaCotizada = z.strictObject({
  productoId: z.string(),
  nombre: z.string(),
  cantidad: z.number(),
  precio_unitario_bs: z.number(),
  subtotal_bs: z.number(),
  precio_lista_bs: z.number().optional(),
  descuento_bs: z.number().optional(),
  oferta: OfertaLinea.nullable().optional(),
});

// 1. buscarProductos
export const EntradaBuscarProductosSchema = z.strictObject({
  texto: z.string().max(200).nullable().optional(),
});
export const ProductoAgenteSchema = z.strictObject({
  id: z.string(),
  nombre: z.string(),
  categoria: z.string(),
  marca: z.string(),
  descripcion: z.string(),
  precio_bs: z.number(),
  stock: z.number(),
  precio_mayoreo_desde_unidades: z.number(),
  atributos: z.record(z.string(), z.string()),
  enlace: z.url().nullable().optional(),
  enlaceCategoria: z.url().nullable().optional(),
  foto: z.url().nullable().optional(),
  oferta: z.null().optional(),
});
export const SalidaBuscarProductosSchema = z.strictObject({
  productos: z.array(ProductoAgenteSchema),
});

// 2. cotizarCarrito
export const EntradaCotizarCarritoSchema = z.strictObject({
  items: z.array(ItemEntrada).min(1),
  entrega: z.enum(["recojo", "delivery"]).optional(),
  zona: z.string().nullable().optional(),
  deliveryExterno: z.boolean().optional(),
});
export const SalidaCotizarCarritoSchema = z.strictObject({
  ok: z.literal(true),
  subtotal_bs: z.number(),
  descuento_bs: z.number().optional(),
  lineas: z.array(LineaCotizada).optional(),
  envio_bs: z.number(),
  total_bs: z.number(),
  zona: z.string().nullable(),
  moneda: z.string(),
  envioPorCotizar: z.literal(false),
});

// 3. crearPedido
export const EntradaCrearPedidoSchema = z.strictObject({
  resourceId: z.string().min(1).max(200),
  tipoEntrega: z.enum(["recojo", "delivery"]).optional(),
  items: z.array(ItemEntrada).min(1),
  /** Pedidos sin pagar del mismo cliente que este sustituye: se cancelan en la misma transacción. */
  reemplazar: z.array(z.string().min(1).max(40)).max(5).nullable().optional(),
  zona: z.string().nullable().optional(),
  direccion: z.string().nullable().optional(),
  deliveryExterno: z.boolean().optional(),
  nombreCliente: z.string().max(120).nullable().optional(),
});
export const SalidaCrearPedidoSchema = z.strictObject({
  codigo: z.string(),
  tenantId: z.string(),
  estado: z.string(),
  pedidoEstado: z.enum(["creado", "confirmado", "completado", "cancelado"]).optional(),
  pagoEstado: z.enum(["pendiente", "por_validar", "pagado", "rechazado", "reembolsado"]).optional(),
  tipoEntrega: z.enum(["recojo", "delivery"]),
  zona: z.string().nullable(),
  items: z.array(LineaCotizada),
  subtotal_bs: z.number(),
  descuento_bs: z.number().optional(),
  envio_bs: z.number(),
  total_bs: z.number(),
  /** Fecha de creación (ISO). */
  creado: z.string(),
  direccion: z.string().nullable().optional(),
  entregaEstado: z.string().nullable().optional(),
  envioPorCotizar: z.boolean().optional(),
});

// 4. modificarPedido
export const EntradaModificarPedidoSchema = z.strictObject({
  resourceId: z.string().min(1).max(200),
  codigo: z.string().min(1).max(40),
  agregar: z.array(ItemEntrada).optional(),
  quitar: z.array(z.string().min(1)).optional(),
  cantidades: z.array(z.strictObject({ productoId: z.string().min(1), cantidad: z.number().int().min(0).max(10_000) })).optional(),
  tipoEntrega: z.enum(["recojo", "delivery"]).optional(),
  direccion: z.string().nullable().optional(),
});
export const SalidaModificarPedidoSchema = z.strictObject({
  ok: z.literal(true),
  pedido: SalidaCrearPedidoSchema,
  cambios: z.array(z.strictObject({ productoId: z.string(), nombre: z.string(), antes: z.number().int(), despues: z.number().int() })),
  entrega: z.null(),
});

// 5. estadoDePedido
export const EntradaEstadoDePedidoSchema = z.strictObject({
  resourceId: z.string().min(1).max(200),
  codigo: z.string().max(40).nullable().optional(),
});
export const SalidaEstadoDePedidoSchema = z.strictObject({
  pedidos: z.array(z.strictObject({
    codigo: z.string(),
    estado: z.string(),
    pedidoEstado: z.enum(["creado", "confirmado", "completado", "cancelado"]).optional(),
    pagoEstado: z.enum(["pendiente", "por_validar", "pagado", "rechazado", "reembolsado"]).optional(),
    situacion: z.string(),
    tipoEntrega: z.enum(["recojo", "delivery"]),
    zona: z.string().nullable(),
    entrega: z.string(),
    items: z.array(LineaCotizada),
    subtotal_bs: z.number().optional(),
    total_bs: z.number(),
    delivery: z.null().optional(),
  })),
});

// 6. registrarComprobante
export const EntradaRegistrarComprobanteSchema = z.strictObject({
  resourceId: z.string().min(1).max(200),
  imagenBase64: z.string().min(16),
  datosLeidos: z.strictObject({
    montoBs: z.number().nullable().optional(),
    fechaOperacion: z.string().nullable().optional(),
    nroOperacion: z.string().nullable().optional(),
    destinatario: z.string().nullable().optional(),
  }).nullable().optional(),
  pedidoCodigo: z.string().max(40).nullable().optional(),
  concepto: z.enum(["pedido", "envio"]).nullable().optional(),
});
export const SalidaRegistrarComprobanteSchema = z.strictObject({
  ok: z.literal(true),
  comprobanteId: z.number().int(),
  pedidoCodigo: z.string(),
  totalBs: z.number(),
  montoLeidoBs: z.number().nullable(),
  validaciones: z.strictObject({
    legible: z.boolean(),
    monto_ok: z.boolean(),
    destinatario_ok: z.boolean(),
    operacion_nueva: z.boolean(),
    fecha_ok: z.boolean(),
  }),
  concepto: z.enum(["pedido", "envio"]),
  estado: z.literal("por_validar"),
});

// 7. cancelarPedido
export const EntradaCancelarPedidoSchema = z.strictObject({
  resourceId: z.string().min(1).max(200),
  codigo: z.string().min(1).max(40),
});
export const SalidaCancelarPedidoSchema = z.strictObject({
  ok: z.literal(true),
  codigo: z.string(),
  stockRestaurado: z.literal(false),
  pagoPendienteDeRevision: z.boolean().optional(),
});

// 8. solicitarDevolucion
export const EntradaSolicitarDevolucionSchema = z.strictObject({
  resourceId: z.string().min(1).max(200),
  pedidoCodigo: z.string().min(1).max(40),
  motivo: z.string().min(1).max(500),
  items: z.array(ItemEntrada).nullable().optional(),
});
export const SalidaSolicitarDevolucionSchema = z.strictObject({
  ok: z.literal(true),
  devolucionId: z.string(),
  montoEstimadoBs: z.number(),
});

// 9. consultarPoliticas
export const EntradaConsultarPoliticasSchema = z.strictObject({
  texto: z.string().max(300),
  k: z.number().int().min(1).max(10).optional(),
});
export const SalidaConsultarPoliticasSchema = z.strictObject({
  hallazgos: z.array(z.strictObject({
    id: z.number(),
    fuenteId: z.number(),
    titulo: z.string(),
    texto: z.string(),
    puntaje: z.number(),
  })),
});

// 10. consultarOfertas
export const EntradaConsultarOfertasSchema = z.strictObject({
  texto: z.string().nullable().optional(),
  productoIds: z.array(z.string()).nullable().optional(),
});
export const SalidaConsultarOfertasSchema = z.strictObject({
  ofertas: z.array(z.never()),
});

// 11. informacionNegocio
export const EntradaInformacionNegocioSchema = z.strictObject({});
export const SalidaInformacionNegocioSchema = z.strictObject({
  nombre: z.string(),
  rubro: z.string(),
  delivery: z.literal(false),
  direccion: z.string(),
  ubicacionLink: z.string(),
  horarioTexto: z.string(),
  recojoDireccion: z.string(),
  recojoHorario: z.string(),
  metodosPago: z.array(z.strictObject({
    tipo: z.string(),
    nombre: z.string(),
    detalle: z.string(),
  })),
  qr: z.strictObject({
    mime: z.string(),
    base64: z.string(),
    vigenteHasta: z.string(),
  }).nullable(),
  enlaceTienda: z.url().nullable().optional(),
  descripcion: z.string(),
  ciudad: z.string(),
  trato: z.enum(["usted", "tu"]),
});

// 12. pedirPersona
export const EntradaPedirPersonaSchema = z.strictObject({
  resourceId: z.string().min(1).max(200),
  resumen: z.string().min(1).max(600),
  detalle: z.string().max(2000).nullable().optional(),
  pedidoCodigo: z.string().max(40).nullable().optional(),
});
export const SalidaPedirPersonaSchema = z.strictObject({
  ok: z.literal(true),
  tareaId: z.number().int(),
  motivo: z.string(),
});

// 13. avisarConversacion
export const EntradaAvisarConversacionSchema = z.strictObject({
  conversacionId: z.string().min(1).max(200),
  resourceId: z.string().min(1).max(200),
  estado: z.enum(["agente", "pide_persona", "tomada"]),
  ultimoAutor: z.string().min(1).max(40),
  vistaPrevia: z.string().max(500),
  ultimoEn: z.string(),
  nombre: z.string().max(120).nullable().optional(),
  tomadaPor: z.string().max(120).nullable().optional(),
  pidePersona: z.boolean().optional(),
  motivo: z.string().max(300).nullable().optional(),
});
export const SalidaAvisarConversacionSchema = z.strictObject({
  ok: z.literal(true),
});

// 14. mediosDeProducto (nueva)
export const EntradaMediosDeProductoSchema = z.strictObject({
  productoId: z.string().min(1).max(120),
});
export const SalidaMediosDeProductoSchema = z.strictObject({
  medios: z.array(z.strictObject({
    id: z.uuid(),
    tipo: z.enum(["imagen", "video"]),
    mime: z.string(),
    url: z.url(),
    texto: z.string().nullable(),
  })),
  demoUrl: z.url().nullable(),
});

// 15. reclamarEntrega (nueva)
export const EntradaReclamarEntregaSchema = z.strictObject({
  entregaId: z.uuid().nullable().optional(),
  pedidoCodigo: z.string().min(1).max(40),
  resourceId: z.string().min(1).max(200),
});
export const SalidaReclamarEntregaSchema = z.strictObject({
  entregas: z.array(z.strictObject({
    id: z.uuid(),
    producto: z.string(),
    unidad: z.number().int().positive(),
    de: z.number().int().positive(),
    enlace: z.url().nullable(),
    pin: z.string().regex(/^\d{6}$/),
  })),
});

// 16. confirmarEntrega (nueva)
export const EntradaConfirmarEntregaSchema = z.strictObject({
  entregaId: z.uuid(),
  estado: z.enum(["enviada", "recibida", "fallida"]),
  mensajeId: z.string().max(200).nullable().optional(),
});
export const SalidaConfirmarEntregaSchema = z.strictObject({
  ok: z.literal(true),
  entregaId: z.uuid(),
  estado: z.enum(["lista", "enviada", "recibida", "anulada"]),
  pedidoCompletado: z.boolean(),
});
