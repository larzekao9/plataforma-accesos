"use client";
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, CircleAlert, Copy, Info, Loader2, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { copiar, iniciales, porcentaje } from "./utilidades";

// Primitivas del sistema de diseño. Todas leen los tokens de globals.css (claro/oscuro automáticos).

// ───────── Estado (chip) ─────────
const TONO_ESTADO: Record<string, "ok" | "warn" | "bad"> = {
  ACTIVA: "ok", ACTIVO: "ok",
  ACTIVANDO: "warn", SUSPENDIDA: "warn", SUSPENDIDO: "warn", PAUSADO: "warn",
};
const CLASES_TONO = { ok: "bg-ok-soft text-ok-text", warn: "bg-warn-soft text-warn-text", bad: "bg-bad-soft text-bad-text" } as const;
const PUNTO_TONO = { ok: "bg-ok", warn: "bg-warn", bad: "bg-bad" } as const;

/** Verde = activa · ámbar = transitoria o en pausa · rojo = terminal. Siempre con texto (no solo color). */
export function Estado({ estado }: { estado: string }) {
  const t = TONO_ESTADO[estado] ?? "bad";
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${CLASES_TONO[t]}`}>
      <span aria-hidden className={`size-1.5 rounded-full ${PUNTO_TONO[t]}`} />
      {estado}
    </span>
  );
}

// ───────── Botón ─────────
type Variante = "primario" | "secundario" | "peligro" | "peligro-suave" | "aviso" | "fantasma" | "whatsapp";
const VARIANTES: Record<Variante, string> = {
  primario: "bg-primary text-on-primary hover:brightness-110",
  secundario: "bg-soft text-texto border border-borde hover:bg-borde/60",
  peligro: "bg-bad text-white hover:brightness-110",
  "peligro-suave": "bg-bad-soft text-bad-text hover:brightness-95",
  aviso: "bg-warn text-white hover:brightness-110",
  fantasma: "text-primary-strong hover:bg-primary-soft",
  whatsapp: "bg-whatsapp text-[#073b1a] hover:brightness-105",
};

export function Boton({ variante = "primario", chico, ancho, cargando, className = "", children, ...r }: {
  variante?: Variante; chico?: boolean; ancho?: boolean; cargando?: boolean; className?: string; children: ReactNode;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...r}
      disabled={r.disabled || cargando}
      className={`inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${chico ? "min-h-9 px-3 text-[13px]" : "min-h-11 px-4 text-sm"} ${ancho ? "w-full" : ""} ${VARIANTES[variante]} ${className}`}
    >
      {cargando && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

// ───────── Campo ─────────
export function Campo({ etiqueta, ayuda, error, derecha, className = "", children }: {
  etiqueta: string; ayuda?: string; error?: string | null; derecha?: ReactNode; className?: string; children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-[13px] font-semibold text-texto">{etiqueta}</label>
        {derecha && <span className="text-[11px] text-muted">{derecha}</span>}
      </div>
      {children(id)}
      {error ? <p role="alert" className="text-xs text-bad-text">{error}</p> : ayuda ? <p className="text-xs text-muted">{ayuda}</p> : null}
    </div>
  );
}
export const claseInput = "min-h-11 w-full rounded-lg border border-borde bg-soft px-3 text-sm text-texto placeholder:text-muted focus:border-primary focus:bg-card";

// ───────── Tarjeta, avisos ─────────
export const Tarjeta = ({ className = "", children }: { className?: string; children: ReactNode }) => (
  <section className={`rounded-xl border border-borde bg-card p-4 sm:p-5 ${className}`}>{children}</section>
);

export function Aviso({ tipo = "info", titulo, children, onCerrar, accion }: {
  tipo?: "info" | "ok" | "warn" | "error"; titulo?: string; children?: ReactNode; onCerrar?: () => void; accion?: ReactNode;
}) {
  const e = { info: ["bg-primary-soft text-primary-strong", Info], ok: ["bg-ok-soft text-ok-text", CheckCircle2], warn: ["bg-warn-soft text-warn-text", AlertTriangle], error: ["bg-bad-soft text-bad-text", CircleAlert] }[tipo] as [string, typeof Info];
  const Icono = e[1];
  return (
    <div role={tipo === "error" ? "alert" : "status"} className={`flex items-start gap-3 rounded-xl p-3.5 ${e[0]}`}>
      <Icono className="mt-0.5 size-5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1 text-sm">{titulo && <p className="font-semibold">{titulo}</p>}{children && <div className={titulo ? "mt-0.5 opacity-90" : ""}>{children}</div>}{accion && <div className="mt-2">{accion}</div>}</div>
      {onCerrar && <button aria-label="Cerrar aviso" onClick={onCerrar} className="rounded p-1 hover:bg-black/5"><X className="size-4" /></button>}
    </div>
  );
}

// ───────── Avatar, barra de cupo ─────────
export const Avatar = ({ nombre, tam = "md" }: { nombre: string | null; tam?: "sm" | "md" }) => (
  <span aria-hidden className={`inline-flex shrink-0 items-center justify-center rounded-full bg-primary-soft font-semibold text-primary-strong ${tam === "sm" ? "size-7 text-[11px]" : "size-9 text-xs"}`}>{iniciales(nombre)}</span>
);

/** Verde hasta 80 %, ámbar desde 80 %, rojo al agotarse (100 %). */
export function BarraCupo({ usado, total, mostrarTexto = true }: { usado: number; total: number; mostrarTexto?: boolean }) {
  const p = porcentaje(usado, total);
  const tono = p >= 100 ? "bg-bad" : p >= 80 ? "bg-warn" : "bg-primary";
  const libres = Math.max(0, total - usado);
  return (
    <div className="min-w-28">
      {mostrarTexto && (
        <div className="mb-1 flex items-baseline justify-between gap-2">
          <span className="font-mono text-[13px] font-semibold tnum">{usado} / {total}</span>
          <span className={`text-[11px] ${p >= 100 ? "font-semibold text-bad-text" : p >= 80 ? "text-warn-text" : "text-muted"}`}>{p >= 100 ? "Agotado" : `${libres} libres`}</span>
        </div>
      )}
      <div role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={usado} aria-label="Uso del cupo" className="h-1.5 overflow-hidden rounded-full bg-borde">
        <div className={`h-full rounded-full ${tono}`} style={{ width: `${p}%` }} />
      </div>
    </div>
  );
}

// ───────── Carga, vacío, error ─────────
export const Esqueletos = ({ n = 3 }: { n?: number }) => (
  <div className="flex flex-col gap-3" aria-busy="true" aria-label="Cargando">{Array.from({ length: n }, (_, i) => <div key={i} className="esqueleto h-24" />)}</div>
);
export const Vacio = ({ titulo, texto, accion }: { titulo: string; texto?: string; accion?: ReactNode }) => (
  <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-borde bg-card px-6 py-10 text-center">
    <p className="font-semibold">{titulo}</p>{texto && <p className="max-w-sm text-sm text-muted">{texto}</p>}{accion}
  </div>
);
export const ErrorCarga = ({ mensaje, onReintentar }: { mensaje: string; onReintentar: () => void }) => (
  <Aviso tipo="error" titulo="No se pudo cargar" accion={<Boton chico variante="secundario" onClick={onReintentar}>Reintentar</Boton>}>{mensaje}</Aviso>
);

// ───────── Paginación (en el navegador) ─────────
export function Paginacion({ pagina, total, porPagina, onCambiar, etiqueta }: { pagina: number; total: number; porPagina: number; onCambiar: (p: number) => void; etiqueta: string }) {
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  const desde = total === 0 ? 0 : (pagina - 1) * porPagina + 1;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-borde px-4 py-3 text-xs text-muted">
      <span>Mostrando {desde}–{Math.min(total, pagina * porPagina)} de {total} {etiqueta}</span>
      <div className="flex items-center gap-1">
        <Boton chico variante="secundario" disabled={pagina <= 1} onClick={() => onCambiar(pagina - 1)} aria-label="Página anterior"><ChevronLeft className="size-4" /></Boton>
        <span className="px-2 tnum">{pagina} / {paginas}</span>
        <Boton chico variante="secundario" disabled={pagina >= paginas} onClick={() => onCambiar(pagina + 1)} aria-label="Página siguiente"><ChevronRight className="size-4" /></Boton>
      </div>
    </div>
  );
}

// ───────── Diálogo (hoja inferior en móvil, centrado en escritorio) ─────────
export function Dialogo({ titulo, subtitulo, icono, tono = "normal", abierto = true, onCerrar, bloquear, pie, children }: {
  titulo: string; subtitulo?: string; icono?: ReactNode; tono?: "normal" | "peligro" | "aviso"; abierto?: boolean; onCerrar: () => void;
  /** Un secreto abierto no se cierra por accidente (clic fuera): solo con el botón. */
  bloquear?: boolean; pie?: ReactNode; children: ReactNode;
}) {
  const caja = useRef<HTMLDivElement>(null);
  const idTitulo = useId();
  useEffect(() => {
    if (!abierto) return;
    const previo = document.activeElement as HTMLElement | null;
    const foco = () => caja.current?.querySelector<HTMLElement>("input, textarea, select, button:not([data-cerrar])")?.focus();
    foco();
    const tecla = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !bloquear) { e.preventDefault(); onCerrar(); return; }
      if (e.key !== "Tab" || !caja.current) return;
      const f = [...caja.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), textarea, select, [tabindex]:not([tabindex="-1"])')];
      if (f.length === 0) return;
      const primero = f[0]!, ultimo = f[f.length - 1]!;
      if (e.shiftKey && document.activeElement === primero) { e.preventDefault(); ultimo.focus(); }
      else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primero.focus(); }
    };
    document.addEventListener("keydown", tecla);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", tecla); document.body.style.overflow = overflow; previo?.focus?.(); };
  }, [abierto, bloquear, onCerrar]);
  if (!abierto) return null;
  const color = tono === "peligro" ? "bg-bad-soft text-bad-text" : tono === "aviso" ? "bg-warn-soft text-warn-text" : "bg-primary-soft text-primary-strong";
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--c-overlay)] backdrop-blur-[2px] sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget && !bloquear) onCerrar(); }}>
      <div ref={caja} role="dialog" aria-modal="true" aria-labelledby={idTitulo} className="entrada flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-borde bg-card sm:max-w-lg sm:rounded-2xl">
        <div className="flex items-start gap-3 p-5 pb-3">
          {icono && <span className={`flex size-10 shrink-0 items-center justify-center rounded-xl ${color}`}>{icono}</span>}
          <div className="min-w-0 flex-1"><h2 id={idTitulo} className="text-lg font-semibold leading-6 tracking-tight">{titulo}</h2>{subtitulo && <p className="text-[13px] text-muted">{subtitulo}</p>}</div>
          {!bloquear && <button data-cerrar aria-label="Cerrar" onClick={onCerrar} className="rounded-lg p-2 text-muted hover:bg-soft"><X className="size-5" /></button>}
        </div>
        <div className="flex flex-col gap-4 overflow-y-auto px-5 pb-4">{children}</div>
        {pie && <div className="pb-seguro flex flex-col-reverse gap-2 border-t border-borde bg-soft/60 p-4 sm:flex-row sm:justify-end">{pie}</div>}
      </div>
    </div>
  );
}

// ───────── Secreto (se muestra UNA sola vez) ─────────
export function BloqueSecreto({ etiqueta, valor, grande }: { etiqueta: string; valor: string; grande?: boolean }) {
  const [ok, setOk] = useState(false);
  return (
    <div>
      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted">{etiqueta}</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
        <div className={`min-w-0 flex-1 select-all break-all rounded-lg border border-borde bg-soft px-3 py-2.5 font-mono ${grande ? "text-center text-[28px] font-bold leading-[34px] tracking-[0.2em]" : "text-[13px] font-medium"}`}>{valor}</div>
        <Boton variante="secundario" onClick={async () => { if (await copiar(valor)) { setOk(true); setTimeout(() => setOk(false), 2000); } }}>
          {ok ? <><CheckCircle2 className="size-4 text-ok-text" aria-hidden />Copiado</> : <><Copy className="size-4" aria-hidden />Copiar</>}
        </Boton>
      </div>
    </div>
  );
}

// ───────── Filtros en píldoras ─────────
export function Pildoras<T extends string>({ opciones, valor, onCambiar }: { opciones: Array<{ valor: T; etiqueta: string; n?: number }>; valor: T; onCambiar: (v: T) => void }) {
  return (
    <div className="flex gap-1.5 overflow-x-auto pb-1" role="tablist">
      {opciones.map((o) => (
        <button key={o.valor} role="tab" aria-selected={valor === o.valor} onClick={() => onCambiar(o.valor)}
          className={`min-h-9 shrink-0 rounded-full px-3.5 text-[13px] font-semibold transition ${valor === o.valor ? "bg-primary text-on-primary" : "bg-card text-muted border border-borde hover:text-texto"}`}>
          {o.etiqueta}{o.n !== undefined && <span className={`ml-1.5 tnum ${valor === o.valor ? "opacity-80" : "text-muted"}`}>{o.n}</span>}
        </button>
      ))}
    </div>
  );
}
