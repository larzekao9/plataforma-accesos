// Quién puede qué. RBAC mínimo + pertenencia (el vendedor solo toca lo suyo).
export type Rol = "administrador" | "vendedor";
export interface Actor { readonly id: string; readonly rol: Rol }

export type Accion =
  | "crear_producto" | "crear_vendedor" | "asignar_producto" | "ajustar_cupo" | "reponer_cupo"
  | "retirar_asignacion" | "revocar_concesion" | "reactivar_concesion" | "ver_auditoria"
  | "emitir_concesion" | "emitir_directo" | "suspender_concesion" | "regenerar_pin" | "regenerar_api_key"
  | "ver_ventas" | "revisar_pagos" | "resolver_reembolso" | "atender_conversaciones" | "configurar_ventas";

export interface Contexto {
  /** Dueño de la asignación sobre la que se quiere emitir. */
  readonly asignacionVendedorId?: string;
  /** Quién emitió la concesión sobre la que se quiere actuar. */
  readonly concesionEmitidaPor?: string;
}

const SOLO_ADMIN: ReadonlySet<Accion> = new Set<Accion>([
  "crear_producto", "crear_vendedor", "asignar_producto", "ajustar_cupo", "reponer_cupo",
  "retirar_asignacion", "revocar_concesion", "reactivar_concesion", "ver_auditoria", "regenerar_api_key", "emitir_directo",
  "ver_ventas", "revisar_pagos", "resolver_reembolso", "atender_conversaciones", "configurar_ventas",
]);

export function puede(actor: Actor, accion: Accion, ctx: Contexto = {}): boolean {
  if (actor.rol === "administrador") return true;
  if (SOLO_ADMIN.has(accion)) return false;
  if (accion === "emitir_concesion") return ctx.asignacionVendedorId === actor.id;
  // suspender / regenerar PIN: solo concesiones que emitió él mismo
  return ctx.concesionEmitidaPor === actor.id;
}
