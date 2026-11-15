import type { EstadoCredencial } from "./credencial.ts";

// Efecto de un evento de gestion sobre una credencial ya existente. Puro.
export type TipoCambio = "concesion.suspendida" | "concesion.reactivada" | "concesion.revocada";

export interface EstadoAplicable { readonly estado: EstadoCredencial; readonly versionSesion: number }

/**
 * Suspender o revocar SUBE `version_sesion` (los productos pueden comparar la versión y cerrar sesiones locales).
 * REVOCADA es terminal: ningún evento posterior la resucita (los eventos tardíos o repetidos son inofensivos).
 */
export function aplicarCambio(c: EstadoAplicable, tipo: TipoCambio): EstadoAplicable {
  if (c.estado === "REVOCADA") return c;
  switch (tipo) {
    case "concesion.suspendida":
      return c.estado === "ACTIVA" ? { estado: "SUSPENDIDA", versionSesion: c.versionSesion + 1 } : c;
    case "concesion.reactivada":
      return c.estado === "SUSPENDIDA" ? { estado: "ACTIVA", versionSesion: c.versionSesion } : c;
    case "concesion.revocada":
      return { estado: "REVOCADA", versionSesion: c.versionSesion + 1 };
  }
}
