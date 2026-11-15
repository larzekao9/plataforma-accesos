"use client";
import { DialogoNuevoPin, DialogoReactivarAcceso, DialogoRevocar, DialogoSuspenderAcceso } from "./dialogos";
import type { Concesion } from "./tipos";

/** Qué diálogo de acceso está abierto y sobre cuál concesión (lo comparten las pantallas del vendedor y del administrador). */
export type SeleccionAcceso = { tipo: "suspender" | "pin" | "reactivar" | "revocar"; concesion: Concesion };

export function DialogosDeAcceso({ sel, cliente, onCerrar, onHecho }: { sel: SeleccionAcceso | null; cliente: (c: Concesion) => string; onCerrar: () => void; onHecho: () => void }) {
  if (!sel) return null;
  const props = { concesion: sel.concesion, cliente: cliente(sel.concesion), onCerrar, onHecho };
  switch (sel.tipo) {
    case "suspender": return <DialogoSuspenderAcceso {...props} />;
    case "pin": return <DialogoNuevoPin {...props} />;
    case "reactivar": return <DialogoReactivarAcceso {...props} />;
    case "revocar": return <DialogoRevocar {...props} />;
  }
}
