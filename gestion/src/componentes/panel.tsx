"use client";
import { LogIn, Timer } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Productos, VistaAuditoria, Vendedores } from "./admin-catalogo";
import { Accesos, Asignaciones, Resumen } from "./admin-operacion";
import { llamar } from "./api";
import { ClientesPanel, IngresosPanel } from "./clientes-ingresos";
import { ConversacionesPanel } from "./conversaciones-panel";
import { NegocioPanel } from "./negocio-panel";
import { Shell } from "./shell";
import type { ResumenVentas, Vista, Yo } from "./tipos";
import { Aviso, Boton, Esqueletos } from "./ui";
import { useDato } from "./utilidades";
import { MisAccesos, MisProductos } from "./vendedor";
import { VentasPanel } from "./ventas-panel";

const TITULOS: Record<Vista, string> = {
  resumen: "Resumen", ventas: "Ventas", conversaciones: "Conversaciones", clientes: "Clientes", ingresos: "Ingresos", negocio: "Mi negocio",
  asignaciones: "Asignaciones", accesos: "Accesos", productos: "Productos", vendedores: "Vendedores", auditoria: "Auditoría",
  "mis-productos": "Mis productos", "mis-accesos": "Mis accesos",
};

const AVISOS: Record<string, { titulo: string; texto: string }> = {
  demasiadas_peticiones: { titulo: "Demasiadas peticiones", texto: "Espera un momento antes de volver a intentarlo." },
  no_disponible: { titulo: "El servicio no está disponible", texto: "No pudimos conectar con el servicio. Intenta de nuevo en unos segundos." },
  sin_permiso: { titulo: "No tienes permiso para hacer esto", texto: "Si crees que es un error, avisa al administrador." },
};

function SesionTerminada() {
  return (
    <div className="flex min-h-dvh items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl border border-borde bg-card p-8 text-center">
        <span className="mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl bg-warn-soft text-warn-text"><Timer className="size-7" aria-hidden /></span>
        <h1 className="text-xl font-semibold tracking-tight">Tu sesión terminó</h1>
        <p className="mt-2 text-sm text-muted">Por seguridad, la sesión se cierra pasado un tiempo o si tu cuenta cambia. Vuelve a entrar para continuar.</p>
        <Boton ancho className="mt-6" onClick={() => window.location.assign("/login?m=sesion")}><LogIn className="size-4" aria-hidden />Ir al inicio de sesión</Boton>
      </div>
    </div>
  );
}

export function Panel() {
  const [yo, setYo] = useState<Yo | null>(null);
  const [vista, setVista] = useState<Vista | null>(null);
  const [filtro, setFiltro] = useState<{ estado?: string; vendedorId?: string; conversacionId?: string } | undefined>();
  const [terminada, setTerminada] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [sonido, setSonido] = useState(false);

  const resumenVentas = useDato<ResumenVentas>(yo?.rol === "administrador" ? "/api/ventas/resumen" : null, ["pedidos", "conversaciones", "ajustes"]);

  useEffect(() => {
    llamar<Yo>("GET", "/api/yo").then((y) => { setYo(y); setVista(y.rol === "administrador" ? "resumen" : "mis-productos"); }).catch(() => setTerminada(true));
    const fin = () => setTerminada(true);
    const av = (e: Event) => setAviso((e as CustomEvent<string>).detail);
    window.addEventListener("sesion-terminada", fin);
    window.addEventListener("aviso-global", av);
    return () => { window.removeEventListener("sesion-terminada", fin); window.removeEventListener("aviso-global", av); };
  }, []);

  const ir = useCallback((v: Vista, f?: { estado?: string; vendedorId?: string; conversacionId?: string }) => {
    setVista(v); setFiltro(f); setVersion((n) => n + 1); window.scrollTo({ top: 0 });
  }, []);
  async function salir() { await llamar("POST", "/api/logout").catch(() => null); window.location.assign("/login"); }

  if (terminada) return <SesionTerminada />;
  if (!yo || !vista) return <main className="mx-auto max-w-md p-6"><Esqueletos n={2} /></main>;

  const info = aviso ? AVISOS[aviso] : null;
  return (
    <Shell yo={yo} vista={vista} onVista={(v) => ir(v)} onSalir={salir} titulo={TITULOS[vista]}
      resumenVentas={resumenVentas.datos} sonido={sonido} onToggleSonido={() => setSonido((s) => !s)}>
      {info && <div className="mb-4"><Aviso tipo={aviso === "sin_permiso" ? "warn" : "error"} titulo={info.titulo} onCerrar={() => setAviso(null)}>{info.texto}</Aviso></div>}
      <div key={`${vista}-${version}`}>
        {vista === "resumen" && <Resumen ir={ir} />}
        {vista === "ventas" && <VentasPanel />}
        {vista === "conversaciones" && <ConversacionesPanel inicial={filtro?.conversacionId} ir={ir} />}
        {vista === "clientes" && <ClientesPanel ir={ir} />}
        {vista === "ingresos" && <IngresosPanel />}
        {vista === "negocio" && <NegocioPanel />}
        {vista === "asignaciones" && <Asignaciones filtro={filtro} />}
        {vista === "accesos" && <Accesos filtro={filtro} />}
        {vista === "productos" && <Productos />}
        {vista === "vendedores" && <Vendedores ir={ir} />}
        {vista === "auditoria" && <VistaAuditoria />}
        {vista === "mis-productos" && <MisProductos ir={ir} />}
        {vista === "mis-accesos" && <MisAccesos ir={ir} filtroInicial={filtro?.estado} />}
      </div>
    </Shell>
  );
}
