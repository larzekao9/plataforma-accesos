import { useCallback, useEffect, useRef, useState } from "react";
import { llamar, mensajeDe } from "./api";
import { suscribirTemas } from "./en-vivo";

export const fecha = (s: string | null, vacio = "—") => (s ? new Date(s).toLocaleDateString("es", { day: "2-digit", month: "short", year: "numeric" }) : vacio);
export const fechaHora = (s: string) => new Date(s).toLocaleString("es", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

/** "hace 3 min" */
export function hace(s: string, ahora = Date.now()): string {
  const seg = Math.max(0, Math.floor((ahora - new Date(s).getTime()) / 1000));
  if (seg < 60) return "hace un momento";
  if (seg < 3600) return `hace ${Math.floor(seg / 60)} min`;
  if (seg < 86_400) return `hace ${Math.floor(seg / 3600)} h`;
  return `hace ${Math.floor(seg / 86_400)} d`;
}

export const iniciales = (nombre: string | null): string => {
  const p = (nombre ?? "").trim().split(/\s+/).filter(Boolean);
  return p.length === 0 ? "?" : (p[0]![0]! + (p[1]?.[0] ?? "")).toUpperCase();
};

export const porcentaje = (usado: number, total: number) => (total <= 0 ? 100 : Math.min(100, Math.round((usado / total) * 100)));

/** Copia al portapapeles; devuelve si se pudo (en http local puede no haber permiso). */
export async function copiar(texto: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(texto); return true; } catch { return false; }
}

/** Mensaje listo para pegar en WhatsApp. Los secretos ya están en pantalla (solo se arma el texto en el navegador). */
export const mensajeWhatsApp = (e: { cliente?: string | null; producto: string; enlace?: string; pin: string }): string =>
  [`Hola${e.cliente ? ` ${e.cliente}` : ""}, este es tu acceso a ${e.producto}:`, e.enlace ? `Enlace: ${e.enlace}` : null, `PIN: ${e.pin}`, "Guarda este mensaje: el PIN es personal."]
    .filter(Boolean).join("\n");

export const bs = (centavos: number) =>
  `Bs ${(centavos / 100).toLocaleString("es-BO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Carga un dato de la API y recarga en segundo plano cuando cambia alguno de sus temas SSE (sin borrar el estado). */
export function useDato<T>(ruta: string | null, temas?: readonly string[]) {
  const [datos, setDatos] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(Boolean(ruta));
  const [version, setVersion] = useState(0);
  const tuvoDatos = useRef(false);
  const temasClave = temas?.join(",") ?? "";

  useEffect(() => {
    if (!ruta) return;
    let vivo = true;
    if (!tuvoDatos.current) setCargando(true);
    llamar<T>("GET", ruta)
      .then((d) => { if (vivo) { tuvoDatos.current = true; setDatos(d); setError(null); } })
      .catch((e) => { if (vivo) setError(mensajeDe(e)); })
      .finally(() => { if (vivo) setCargando(false); });
    return () => { vivo = false; };
  }, [ruta, version]);

  const recargar = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!ruta || !temasClave) return;
    return suscribirTemas(temasClave.split(","), recargar);
  }, [ruta, temasClave, recargar]);

  return { datos, error, cargando, recargar };
}

/** Carga una lista de la API con estado de carga, error y recarga automática en vivo por temas. */
export function useLista<T>(ruta: string | null, temas?: readonly string[]) {
  return useDato<T[]>(ruta, temas);
}
