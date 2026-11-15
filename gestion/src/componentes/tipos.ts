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

export type Vista = "resumen" | "asignaciones" | "accesos" | "productos" | "vendedores" | "auditoria" | "mis-productos" | "mis-accesos";
/** Navegación entre pantallas, con un filtro inicial opcional (p. ej. "ver solo suspendidos"). */
export type Ir = (vista: Vista, filtro?: { estado?: string; vendedorId?: string }) => void;
