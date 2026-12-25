/** Formas de los datos que devuelve la API del panel (ver docs/HANDOFF_PANEL.md §8). */
export type Rol = "administrador" | "vendedor";
export interface Yo { id: string; rol: Rol; nombre: string }
export interface Producto { id: string; slug: string; nombre: string; tipo: string; vigenciaTipo: string; vigenciaDias: number | null; ttl: number; estado: string; pinEn: "portal" | "producto"; urlEnlace: string | null }
export interface Vendedor { id: string; usuario: string; nombre: string; estado: string }
export interface Asignacion {
  id: string; productoId: string; productoSlug: string; productoNombre: string; vendedorId: string; vendedor: string;
  cupoTotal: number; cupoUsado: number; vence: string | null; estado: string;
}
export interface Concesion { id: string; productoSlug: string; estado: string; vence: string | null; creadoEn: string; titular: string | null; vendedorId: string; puedeSuspender: boolean }
export interface FilaAuditoria { id: number; actorId: string; actorRol: string; accion: string; objetoTipo: string; objetoId: string; en: string }
export interface Auditoria { filas: FilaAuditoria[]; cadena: { ok: boolean; filas: number; enId?: number } }
/** Respuesta de la emisión: el enlace y el PIN salen UNA sola vez. */
export interface Emision { concesion_id: string; enlace: string; pin: string; vence: string | null }

export type Vista =
  | "resumen" | "ventas" | "conversaciones" | "clientes" | "ingresos" | "negocio"
  | "asignaciones" | "accesos" | "productos" | "vendedores" | "auditoria"
  | "mis-productos" | "mis-accesos";
/** Navegación entre pantallas, con un filtro inicial opcional (p. ej. "ver solo suspendidos"). */
export type Ir = (vista: Vista, filtro?: { estado?: string; vendedorId?: string; conversacionId?: string }) => void;

export interface ResumenVentas {
  porRevisar: number;
  pidenPersona: number;
  reembolsosPendientes: number;
  listoParaVender: { listo: boolean; faltantes: string[]; qrPorVencer: boolean };
}

export interface ComprobantePendiente {
  id: number;
  pedidoId: string;
  pedidoCodigo: string;
  totalCentavos: number;
  clienteNombre: string | null;
  clienteCanal: string;
  datosLeidos: { montoBs?: number | null; fechaOperacion?: string | null; nroOperacion?: string | null; destinatario?: string | null } | null;
  nroOperacion: string | null;
  alertas: string[];
  creadoEn: string;
}

export interface EntregaVentaPanel {
  id: string;
  itemId: string;
  unidad: number;
  concesionId: string;
  estado: string;
  enviadaEn: string | null;
  recibidaEn: string | null;
}

export interface PedidoVentaPanel {
  id: string;
  codigo: string;
  clienteId: string;
  clienteNombre: string | null;
  clienteCanal: string;
  pedidoEstado: string;
  pagoEstado: string;
  totalCentavos: number;
  creadoEn: string;
  pagadoEn: string | null;
  items: Array<{ id: string; nombre: string; cantidad: number; precioCentavos: number }>;
  entregas: EntregaVentaPanel[];
}

export interface ReembolsoPanel {
  id: string;
  pedidoId: string;
  pedidoCodigo: string;
  totalCentavos: number;
  clienteNombre: string | null;
  motivo: string;
  estado: string;
  montoCentavos: number | null;
  nota: string | null;
  creadoEn: string;
  entregas: EntregaVentaPanel[];
}

export interface DatosVentasPanel {
  porRevisar: ComprobantePendiente[];
  pedidos: PedidoVentaPanel[];
  reembolsos: ReembolsoPanel[];
}

export interface ClientePanel {
  id: string;
  canal: string;
  nombre: string | null;
  compras: number;
  totalGastadoCentavos: number;
  ultimoEn: string;
  conversacionId: string | null;
  pedidos: Array<{
    id: string;
    codigo: string;
    pedidoEstado: string;
    pagoEstado: string;
    totalCentavos: number;
    creadoEn: string;
    accesos: Array<{ concesionId: string; estado: string; concesionEstado: string }>;
  }>;
}

export interface ReporteIngresos {
  zona: string;
  desde: string;
  hasta: string;
  cobradoCentavos: number;
  reembolsadoCentavos: number;
  netoCentavos: number;
  unidades: number;
  porProducto: Array<{ productoId: string; nombre: string; unidades: number; montoCentavos: number }>;
}

export interface FichaVentaPanel {
  productoId: string;
  precioCentavos: number;
  descripcion: string;
  demoUrl: string | null;
  publicado: boolean;
  orden: number;
  maxPorPedido: number;
  medios: Array<{ id: string; tipo: string; mime: string; bytes: number; texto: string | null; orden: number; url: string }>;
}

export interface ConversacionListaPanel {
  id: string;
  resourceId: string;
  nombre: string | null;
  estado: "agente" | "pide_persona" | "tomada";
  tomadaPor: string | null;
  ultimoAutor: string;
  vistaPrevia: string;
  ultimoEn: string;
  sinLeer: number;
  motivo: string | null;
  nivel?: "caliente" | "tibio" | "frio" | null;
  seguimiento?: "enviado" | "ya_tuvo" | "despues" | "no" | null;
  resumen?: string | null;
  recordatorio?: { enviadoEn: string | null; proximoEn: string | null; navidadEn?: string | null; navidadEnviadaEn?: string | null; pedidos: string[]; silenciado: boolean } | null;
  pedido?: { codigo: string; totalCentavos: number; situacion: "por_revisar" | "por_pagar" | "pagado" } | null;
}

export interface NegocioPanelDatos {
  config: {
    nombre: string;
    rubro: string;
    descripcion: string;
    horario: Record<string, Array<{ desde: string; hasta: string }>> | null;
    ciudad: string;
    sitioWeb: string;
    trato: "usted" | "tu";
    qrTitular: string;
    qrCuenta: string;
    qrBanco: string;
    tieneQr: boolean;
    qrVigenteHasta: string | null;
  } | null;
  politicas: Array<{ id: number; titulo: string; texto: string; estado: "borrador" | "publicada"; orden: number }>;
  listoParaVender: { listo: boolean; faltantes: string[]; qrPorVencer: boolean };
}
