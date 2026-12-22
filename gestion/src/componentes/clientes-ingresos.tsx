"use client";
import { MessageSquare } from "lucide-react";
import { useState } from "react";
import type { ClientePanel, Ir, ReporteIngresos } from "./tipos";
import { Boton, Campo, ErrorCarga, Esqueletos, Tarjeta, Vacio, claseInput } from "./ui";
import { bs, fechaHora, useDato, useLista } from "./utilidades";

export function ClientesPanel({ ir }: { ir: Ir }) {
  const { datos, error, cargando, recargar } = useLista<ClientePanel>("/api/ventas/clientes", ["clientes", "pedidos"]);
  const [abierto, setAbierto] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-primary-strong">Clientes</p>
        <h1 className="text-2xl font-bold tracking-tight">Clientes de WhatsApp</h1>
      </div>
      {cargando && !datos && <Esqueletos n={2} />}
      {error && <ErrorCarga mensaje={error} onReintentar={recargar} />}
      {datos && datos.length === 0 && <Tarjeta><Vacio titulo="Aún no hay clientes registrados." texto="Aparecen automáticamente cuando escriben o hacen un pedido." /></Tarjeta>}
      <div className="space-y-3">
        {(datos ?? []).map((c) => (
          <Tarjeta key={c.id}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-bold">{c.nombre ?? "Sin nombre"} <span className="font-mono text-xs text-muted">· {c.canal}</span></p>
                <p className="text-xs text-muted">{c.compras} compra(s) · Total: {bs(c.totalGastadoCentavos)} · Última actividad: {fechaHora(c.ultimoEn)}</p>
              </div>
              <div className="flex gap-2">
                {c.conversacionId && (
                  <Boton chico variante="secundario" onClick={() => ir("conversaciones", { conversacionId: c.conversacionId! })}><MessageSquare className="size-3.5" aria-hidden />Ir al chat</Boton>
                )}
                <Boton chico variante="fantasma" onClick={() => setAbierto(abierto === c.id ? null : c.id)}>{abierto === c.id ? "Ocultar" : "Pedidos y accesos"}</Boton>
              </div>
            </div>
            {abierto === c.id && (
              <div className="mt-3 space-y-2 border-t border-borde pt-3 text-xs">
                {c.pedidos.length === 0 ? <p className="text-muted">Sin pedidos todavía.</p> : c.pedidos.map((p) => (
                  <div key={p.id} className="rounded-lg bg-soft p-2.5">
                    <p className="font-semibold">{p.codigo} · {bs(p.totalCentavos)} · {p.pedidoEstado} / {p.pagoEstado}</p>
                    {p.accesos.length > 0 && <p className="mt-1 text-muted">Accesos: {p.accesos.map((a) => `${a.concesionEstado} (${a.estado})`).join(", ")}</p>}
                  </div>
                ))}
              </div>
            )}
          </Tarjeta>
        ))}
      </div>
    </div>
  );
}

export function IngresosPanel() {
  const [periodo, setPeriodo] = useState<"hoy" | "7d" | "mes" | "rango">("hoy");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const qs = periodo === "rango" && desde ? `periodo=rango&desde=${encodeURIComponent(desde)}&hasta=${encodeURIComponent(hasta)}` : `periodo=${periodo}`;
  const { datos, error, cargando, recargar } = useDato<ReporteIngresos>(`/api/ventas/ingresos?${qs}`, ["pedidos"]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-primary-strong">Finanzas (America/La_Paz)</p>
          <h1 className="text-2xl font-bold tracking-tight">Ingresos</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {(["hoy", "7d", "mes", "rango"] as const).map((p) => (
            <Boton key={p} chico variante={periodo === p ? "primario" : "secundario"} onClick={() => setPeriodo(p)}>
              {p === "hoy" ? "Hoy" : p === "7d" ? "7 días" : p === "mes" ? "Mes" : "Rango"}
            </Boton>
          ))}
        </div>
      </div>

      {periodo === "rango" && (
        <Tarjeta className="grid gap-3 sm:grid-cols-2">
          <Campo etiqueta="Desde">{(id) => <input id={id} type="date" className={claseInput} value={desde} onChange={(e) => setDesde(e.target.value)} />}</Campo>
          <Campo etiqueta="Hasta">{(id) => <input id={id} type="date" className={claseInput} value={hasta} onChange={(e) => setHasta(e.target.value)} />}</Campo>
        </Tarjeta>
      )}

      {cargando && !datos && <Esqueletos n={2} />}
      {error && <ErrorCarga mensaje={error} onReintentar={recargar} />}
      {datos && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Tarjeta><p className="text-xs text-muted">Cobrado</p><p className="mt-1 text-2xl font-bold">{bs(datos.cobradoCentavos)}</p></Tarjeta>
            <Tarjeta><p className="text-xs text-muted">Reembolsado</p><p className="mt-1 text-2xl font-bold">{bs(datos.reembolsadoCentavos)}</p></Tarjeta>
            <Tarjeta><p className="text-xs text-muted">Neto</p><p className="mt-1 text-2xl font-bold text-primary-strong">{bs(datos.netoCentavos)}</p></Tarjeta>
            <Tarjeta><p className="text-xs text-muted">Unidades vendidas</p><p className="mt-1 text-2xl font-bold">{datos.unidades}</p></Tarjeta>
          </div>
          <Tarjeta>
            <h2 className="mb-3 text-base font-semibold">Por producto</h2>
            {datos.porProducto.length === 0 ? <Vacio titulo="Sin movimientos en este periodo." texto="Los ingresos se registran al aprobar comprobantes." /> : (
              <div className="divide-y divide-borde text-sm">
                {datos.porProducto.map((p) => (
                  <div key={p.productoId} className="flex items-center justify-between py-2.5">
                    <span>{p.nombre} ({p.unidades} u.)</span>
                    <span className="font-semibold">{bs(p.montoCentavos)}</span>
                  </div>
                ))}
              </div>
            )}
          </Tarjeta>
        </>
      )}
    </div>
  );
}
