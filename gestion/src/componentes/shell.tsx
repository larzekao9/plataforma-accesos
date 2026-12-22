"use client";
import {
  Archive, BarChart3, ClipboardList, Gauge, KeyRound, LayoutDashboard, LogOut,
  MessageSquare, MoreHorizontal, PieChart, ShieldCheck, ShoppingBag, Store, UserCheck, Users,
  Volume2, VolumeX, WifiOff,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { useEstadoEnVivo } from "./en-vivo";
import type { ResumenVentas, Vista, Yo } from "./tipos";
import { Avatar } from "./ui";

interface Item { vista: Vista; etiqueta: string; icono: typeof Gauge; badge?: number }

const VENDEDOR: Item[] = [
  { vista: "mis-productos", etiqueta: "Mis productos", icono: Archive },
  { vista: "mis-accesos", etiqueta: "Mis accesos", icono: ClipboardList },
];

export function Shell({
  yo, vista, onVista, onSalir, titulo, resumenVentas, sonido, onToggleSonido, children,
}: {
  yo: Yo;
  vista: Vista;
  onVista: (v: Vista) => void;
  onSalir: () => void;
  titulo: string;
  resumenVentas?: ResumenVentas | null;
  sonido?: boolean;
  onToggleSonido?: () => void;
  children: ReactNode;
}) {
  const [masAbierto, setMasAbierto] = useState(false);
  const reconectando = useEstadoEnVivo();

  const adminItems: Item[] = [
    { vista: "resumen", etiqueta: "Resumen", icono: LayoutDashboard },
    { vista: "ventas", etiqueta: "Ventas", icono: ShoppingBag, badge: (resumenVentas?.porRevisar ?? 0) + (resumenVentas?.reembolsosPendientes ?? 0) },
    { vista: "conversaciones", etiqueta: "Conversaciones", icono: MessageSquare, badge: resumenVentas?.pidenPersona ?? 0 },
    { vista: "clientes", etiqueta: "Clientes", icono: UserCheck },
    { vista: "ingresos", etiqueta: "Ingresos", icono: BarChart3 },
    { vista: "accesos", etiqueta: "Accesos", icono: KeyRound },
    { vista: "productos", etiqueta: "Productos", icono: Archive },
    { vista: "negocio", etiqueta: "Mi negocio", icono: Store },
    { vista: "asignaciones", etiqueta: "Asignaciones", icono: PieChart },
    { vista: "vendedores", etiqueta: "Vendedores", icono: Users },
    { vista: "auditoria", etiqueta: "Auditoría", icono: ShieldCheck },
  ];

  const items = yo.rol === "administrador" ? adminItems : VENDEDOR;
  const movilPrincipales = yo.rol === "administrador"
    ? adminItems.filter((i) => ["resumen", "ventas", "conversaciones", "accesos"].includes(i.vista))
    : VENDEDOR;
  const movilExtras = yo.rol === "administrador"
    ? adminItems.filter((i) => !["resumen", "ventas", "conversaciones", "accesos"].includes(i.vista))
    : [];
  const rol = yo.rol === "administrador" ? "Administrador" : "Vendedor";

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[248px_1fr]">
      <aside className="sticky top-0 hidden h-dvh flex-col gap-5 overflow-y-auto border-r border-borde bg-card p-4 md:flex">
        <div className="flex items-center gap-3 px-1 pt-1">
          <span className="flex size-10 items-center justify-center rounded-xl bg-primary text-on-primary"><ShieldCheck className="size-5" aria-hidden /></span>
          <div><p className="text-[15px] font-semibold leading-5 tracking-tight">Gestión de Accesos</p><p className="text-xs text-muted">Soberanía &amp; Control</p></div>
        </div>
        <nav aria-label="Principal" className="flex flex-col gap-1">
          {items.map(({ vista: v, etiqueta, icono: Icono, badge }) => (
            <button key={v} onClick={() => onVista(v)} aria-current={vista === v ? "page" : undefined}
              className={`flex min-h-10 items-center justify-between gap-2 rounded-lg px-3 text-sm font-medium transition ${vista === v ? "bg-primary text-on-primary" : "text-muted hover:bg-soft hover:text-texto"}`}>
              <span className="flex items-center gap-3"><Icono className="size-[18px]" aria-hidden />{etiqueta}</span>
              {badge && badge > 0 ? <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${vista === v ? "bg-card/20 text-on-primary" : "bg-warn text-white"}`}>{badge}</span> : null}
            </button>
          ))}
        </nav>
        <div className="mt-auto rounded-lg bg-soft p-3 text-xs text-muted">Los enlaces y PIN se muestran una sola vez y nunca se guardan en claro.</div>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-borde bg-surface/90 px-4 py-3 backdrop-blur md:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex size-9 items-center justify-center rounded-lg bg-primary text-on-primary md:hidden"><ShieldCheck className="size-5" aria-hidden /></span>
            <div className="min-w-0"><p className="truncate text-[15px] font-semibold tracking-tight md:text-lg">{titulo}</p><p className="truncate text-xs text-muted md:hidden">Hola, {yo.nombre}</p></div>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            {reconectando && (
              <span className="inline-flex items-center gap-1 rounded-full bg-warn-soft px-2.5 py-1 text-xs font-semibold text-warn-text">
                <WifiOff className="size-3.5" aria-hidden />Reconectando…
              </span>
            )}
            {yo.rol === "administrador" && onToggleSonido && (
              <button onClick={onToggleSonido} title={sonido ? "Silenciar avisos" : "Activar sonido de avisos"} className="flex min-h-9 items-center rounded-lg px-2 text-muted hover:bg-soft hover:text-texto" aria-label="Sonido de avisos">
                {sonido ? <Volume2 className="size-4" aria-hidden /> : <VolumeX className="size-4" aria-hidden />}
              </button>
            )}
            <div className="hidden text-right md:block"><p className="text-sm font-semibold leading-4">{yo.nombre}</p><p className="text-xs text-muted">{rol}</p></div>
            <Avatar nombre={yo.nombre} />
            <button onClick={onSalir} className="flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-medium text-muted hover:bg-soft hover:text-texto" aria-label="Salir"><LogOut className="size-4" aria-hidden /><span className="hidden sm:inline">Salir</span></button>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1080px] flex-1 px-4 pb-28 pt-5 md:px-8 md:pb-10 md:pt-7">{children}</main>
      </div>

      {masAbierto && movilExtras.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/40 md:hidden" onClick={() => setMasAbierto(false)}>
          <div className="w-full rounded-t-2xl border-t border-borde bg-card p-4 pb-8" onClick={(e) => e.stopPropagation()}>
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted">Más secciones</p>
            <div className="grid grid-cols-2 gap-2">
              {movilExtras.map(({ vista: v, etiqueta, icono: Icono }) => (
                <button key={v} onClick={() => { onVista(v); setMasAbierto(false); }}
                  className={`flex items-center gap-2.5 rounded-lg p-3 text-sm font-medium ${vista === v ? "bg-primary text-on-primary" : "bg-soft text-texto"}`}>
                  <Icono className="size-4" aria-hidden />{etiqueta}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <nav aria-label="Principal" className="pb-seguro fixed inset-x-0 bottom-0 z-40 grid border-t border-borde bg-card md:hidden"
        style={{ gridTemplateColumns: `repeat(${movilPrincipales.length + (movilExtras.length ? 1 : 0)}, minmax(0, 1fr))` }}>
        {movilPrincipales.map(({ vista: v, etiqueta, icono: Icono, badge }) => (
          <button key={v} onClick={() => onVista(v)} aria-current={vista === v ? "page" : undefined}
            className={`relative flex min-h-16 flex-col items-center justify-center gap-1 text-[11px] font-semibold ${vista === v ? "text-primary-strong" : "text-muted"}`}>
            <Icono className="size-5" aria-hidden />
            {etiqueta}
            {badge && badge > 0 ? <span className="absolute right-2 top-2 rounded-full bg-warn px-1.5 text-[10px] font-bold text-white">{badge}</span> : null}
          </button>
        ))}
        {movilExtras.length > 0 && (
          <button onClick={() => setMasAbierto(true)} className="flex min-h-16 flex-col items-center justify-center gap-1 text-[11px] font-semibold text-muted">
            <MoreHorizontal className="size-5" aria-hidden />Más
          </button>
        )}
      </nav>
    </div>
  );
}
