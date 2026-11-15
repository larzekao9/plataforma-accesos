"use client";
import { Archive, ClipboardList, Gauge, KeyRound, LayoutDashboard, LogOut, PieChart, ShieldCheck, Users } from "lucide-react";
import type { ReactNode } from "react";
import type { Vista, Yo } from "./tipos";
import { Avatar } from "./ui";

interface Item { vista: Vista; etiqueta: string; icono: typeof Gauge }
const ADMIN: Item[] = [
  { vista: "resumen", etiqueta: "Resumen", icono: LayoutDashboard },
  { vista: "asignaciones", etiqueta: "Asignaciones", icono: PieChart },
  { vista: "accesos", etiqueta: "Accesos", icono: KeyRound },
  { vista: "productos", etiqueta: "Productos", icono: Archive },
  { vista: "vendedores", etiqueta: "Vendedores", icono: Users },
  { vista: "auditoria", etiqueta: "Auditoría", icono: ShieldCheck },
];
const VENDEDOR: Item[] = [
  { vista: "mis-productos", etiqueta: "Mis productos", icono: Archive },
  { vista: "mis-accesos", etiqueta: "Mis accesos", icono: ClipboardList },
];

/**
 * Armazón del panel. Escritorio: barra lateral + cabecera. Móvil: cabecera compacta + barra de navegación inferior
 * (el vendedor trabaja desde el celular, con una mano).
 */
export function Shell({ yo, vista, onVista, onSalir, titulo, children }: { yo: Yo; vista: Vista; onVista: (v: Vista) => void; onSalir: () => void; titulo: string; children: ReactNode }) {
  const items = yo.rol === "administrador" ? ADMIN : VENDEDOR;
  const rol = yo.rol === "administrador" ? "Administrador" : "Vendedor";
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[248px_1fr]">
      {/* Barra lateral (escritorio) */}
      <aside className="sticky top-0 hidden h-dvh flex-col gap-6 border-r border-borde bg-card p-4 md:flex">
        <div className="flex items-center gap-3 px-1 pt-1">
          <span className="flex size-10 items-center justify-center rounded-xl bg-primary text-on-primary"><ShieldCheck className="size-5" aria-hidden /></span>
          <div><p className="text-[15px] font-semibold leading-5 tracking-tight">Gestión de Accesos</p><p className="text-xs text-muted">Soberanía &amp; Control</p></div>
        </div>
        <nav aria-label="Principal" className="flex flex-col gap-1">
          {items.map(({ vista: v, etiqueta, icono: Icono }) => (
            <button key={v} onClick={() => onVista(v)} aria-current={vista === v ? "page" : undefined}
              className={`flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium transition ${vista === v ? "bg-primary text-on-primary" : "text-muted hover:bg-soft hover:text-texto"}`}>
              <Icono className="size-[18px]" aria-hidden />{etiqueta}
            </button>
          ))}
        </nav>
        <div className="mt-auto rounded-lg bg-soft p-3 text-xs text-muted">Los enlaces y PIN se muestran una sola vez y nunca se guardan en claro.</div>
      </aside>

      <div className="flex min-w-0 flex-col">
        {/* Cabecera */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-borde bg-surface/90 px-4 py-3 backdrop-blur md:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-9 items-center justify-center rounded-lg bg-primary text-on-primary md:hidden"><ShieldCheck className="size-5" aria-hidden /></span>
            <div className="min-w-0"><p className="truncate text-[15px] font-semibold tracking-tight md:text-lg">{titulo}</p><p className="truncate text-xs text-muted md:hidden">Hola, {yo.nombre}</p></div>
          </div>
          <div className="flex items-center gap-3">
            <div className="hidden text-right md:block"><p className="text-sm font-semibold leading-4">{yo.nombre}</p><p className="text-xs text-muted">{rol}</p></div>
            <Avatar nombre={yo.nombre} />
            <button onClick={onSalir} className="flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-medium text-muted hover:bg-soft hover:text-texto" aria-label="Salir"><LogOut className="size-4" aria-hidden /><span className="hidden sm:inline">Salir</span></button>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1080px] flex-1 px-4 pb-28 pt-5 md:px-8 md:pb-10 md:pt-7">{children}</main>
      </div>

      {/* Navegación inferior (móvil) */}
      <nav aria-label="Principal" className="pb-seguro fixed inset-x-0 bottom-0 z-40 grid border-t border-borde bg-card md:hidden" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map(({ vista: v, etiqueta, icono: Icono }) => (
          <button key={v} onClick={() => onVista(v)} aria-current={vista === v ? "page" : undefined} className={`flex min-h-16 flex-col items-center justify-center gap-1 text-[11px] font-semibold ${vista === v ? "text-primary-strong" : "text-muted"}`}>
            <Icono className="size-5" aria-hidden />{etiqueta}
          </button>
        ))}
      </nav>
    </div>
  );
}
