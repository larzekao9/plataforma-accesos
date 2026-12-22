import { diaBolivia } from "./horario.ts";
import { fallo, ok, type Resultado } from "./resultado.ts";

export type EstadoPedidoVenta = "creado" | "confirmado" | "completado" | "cancelado";
export type EstadoPagoVenta = "pendiente" | "por_validar" | "pagado" | "rechazado" | "reembolsado";
export type EstadoEntregaVenta = "lista" | "enviada" | "recibida" | "anulada";

export const MAX_UNIDADES_PEDIDO = 50;
export const HORAS_CANCELACION_IMPAGO = 72;
export const DIAS_LIMPIEZA_SECRETOS = 7;
export const DIAS_SECRETO_SIN_ENVIAR = 30;

const TRANSICIONES_PEDIDO: Record<EstadoPedidoVenta, readonly EstadoPedidoVenta[]> = {
  creado: ["confirmado", "cancelado"],
  confirmado: ["completado"],
  completado: [],
  cancelado: [],
};

const TRANSICIONES_PAGO: Record<EstadoPagoVenta, readonly EstadoPagoVenta[]> = {
  pendiente: ["por_validar"],
  por_validar: ["pagado", "rechazado"],
  rechazado: ["por_validar"],
  pagado: ["reembolsado"],
  reembolsado: [],
};

const TRANSICIONES_ENTREGA: Record<EstadoEntregaVenta, readonly EstadoEntregaVenta[]> = {
  lista: ["enviada", "anulada"],
  enviada: ["recibida", "anulada"],
  recibida: ["anulada"],
  anulada: [],
};

export function transicionarPedidoVenta(actual: EstadoPedidoVenta, destino: EstadoPedidoVenta): Resultado<EstadoPedidoVenta, "TRANSICION_INVALIDA"> {
  return TRANSICIONES_PEDIDO[actual].includes(destino) ? ok(destino) : fallo("TRANSICION_INVALIDA");
}

export function transicionarPagoVenta(actual: EstadoPagoVenta, destino: EstadoPagoVenta): Resultado<EstadoPagoVenta, "TRANSICION_INVALIDA"> {
  return TRANSICIONES_PAGO[actual].includes(destino) ? ok(destino) : fallo("TRANSICION_INVALIDA");
}

export function transicionarEntregaVenta(actual: EstadoEntregaVenta, destino: EstadoEntregaVenta): Resultado<EstadoEntregaVenta, "TRANSICION_INVALIDA"> {
  return TRANSICIONES_ENTREGA[actual].includes(destino) ? ok(destino) : fallo("TRANSICION_INVALIDA");
}

/** Solo se puede modificar o cancelar un pedido con pago pendiente o rechazado (y no cancelado). */
export function puedeModificarOCancelar(pedidoEstado: EstadoPedidoVenta, pagoEstado: EstadoPagoVenta): boolean {
  return pedidoEstado !== "cancelado" && (pagoEstado === "pendiente" || pagoEstado === "rechazado");
}

/** El pedido pasa a completado cuando todas sus entregas vigentes están enviadas o recibidas. */
export function todasEntregasEnviadas(estados: readonly EstadoEntregaVenta[]): boolean {
  const vigentes = estados.filter((e) => e !== "anulada");
  return vigentes.length > 0 && vigentes.every((e) => e === "enviada" || e === "recibida");
}

export function calcularTotalCentavos(items: readonly { cantidad: number; precioCentavos: number }[]): Resultado<number, "CANTIDAD_INVALIDA" | "LIMITE_UNIDADES"> {
  let unidades = 0;
  let total = 0;
  for (const item of items) {
    if (!Number.isInteger(item.cantidad) || item.cantidad <= 0) return fallo("CANTIDAD_INVALIDA");
    if (!Number.isInteger(item.precioCentavos) || item.precioCentavos <= 0) return fallo("CANTIDAD_INVALIDA");
    unidades += item.cantidad;
    total += item.cantidad * item.precioCentavos;
  }
  if (unidades <= 0) return fallo("CANTIDAD_INVALIDA");
  if (unidades > MAX_UNIDADES_PEDIDO) return fallo("LIMITE_UNIDADES");
  return ok(total);
}

export interface DatosComprobanteLeidos {
  readonly montoBs?: number | null;
  readonly fechaOperacion?: string | null;
  readonly nroOperacion?: string | null;
  readonly destinatario?: string | null;
}

export interface ValidacionesComprobante {
  readonly legible: boolean;
  readonly monto_ok: boolean;
  readonly destinatario_ok: boolean;
  readonly operacion_nueva: boolean;
  readonly fecha_ok: boolean;
}

const normTexto = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/** «ARZE KAO LUIS ANGEL» y «Luis Angel Arze Kao» son la misma persona: los bancos cambian el orden o recortan. */
function mismasPalabras(a: string, b: string): boolean {
  const [corto, largo] = [new Set(a.split(" ")), new Set(b.split(" "))].sort((x, y) => x.size - y.size) as [Set<string>, Set<string>];
  return corto.size >= 2 && [...corto].every((p) => largo.has(p));
}

/** Validaciones puras de un comprobante contra el pedido y titular configurado. Nunca rechazan solas: producen alertas. */
export function validarDatosComprobante(
  datos: DatosComprobanteLeidos,
  p: { totalCentavos: number; titularEsperado: string; operacionNueva: boolean; pedidoCreadoEn: Date; ahora: Date },
): { validaciones: ValidacionesComprobante; alertas: string[] } {
  const totalBs = p.totalCentavos / 100;
  const monto_ok = typeof datos.montoBs === "number" && Number.isFinite(datos.montoBs) && Math.abs(datos.montoBs - totalBs) < 0.005;

  const dest = datos.destinatario ? normTexto(datos.destinatario) : "";
  const esperado = normTexto(p.titularEsperado);
  const destinatario_ok = !!dest && !!esperado && (dest.includes(esperado) || esperado.includes(dest) || mismasPalabras(dest, esperado));

  let fecha_ok = false;
  // El agente puede mandarla con hora («2026-12-22T00:00:00…»): solo cuenta el día impreso en el comprobante.
  const diaOperacion = datos.fechaOperacion?.slice(0, 10) ?? "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(diaOperacion)) {
    const fechaPedidoDia = diaBolivia(p.pedidoCreadoEn);
    const hoyDia = diaBolivia(p.ahora);
    fecha_ok = diaOperacion >= fechaPedidoDia && diaOperacion <= hoyDia;
  }

  const legible = datos.montoBs != null && !!datos.nroOperacion && !!datos.fechaOperacion && !!datos.destinatario;
  const validaciones: ValidacionesComprobante = {
    legible,
    monto_ok,
    destinatario_ok,
    operacion_nueva: p.operacionNueva,
    fecha_ok,
  };

  const alertas: string[] = [];
  if (!legible) alertas.push("No se pudieron leer todos los datos del comprobante");
  if (datos.montoBs != null && !monto_ok) alertas.push("El monto leído no coincide con el total del pedido");
  if (datos.destinatario && !destinatario_ok) alertas.push("El destinatario no coincide con el titular del QR");
  if (!p.operacionNueva) alertas.push("El número de operación ya existe en otro comprobante");
  if (datos.fechaOperacion && !fecha_ok) alertas.push("La fecha del comprobante es anterior al pedido o futura");

  return { validaciones, alertas };
}
