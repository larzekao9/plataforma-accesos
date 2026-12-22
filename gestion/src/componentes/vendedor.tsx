"use client";
import { CalendarClock, KeyRound, PauseCircle, PlusCircle, Search, Send } from "lucide-react";
import { useMemo, useState } from "react";
import { DialogosDeAcceso, type SeleccionAcceso } from "./accesos-comun";
import { DialogoAccesoEmitido, DialogoEmitir } from "./dialogos";
import type { Asignacion, Concesion, Emision, Ir } from "./tipos";
import { Avatar, BarraCupo, Boton, ErrorCarga, Esqueletos, Estado, Pildoras, Tarjeta, Vacio, claseInput } from "./ui";
import { fecha, useLista } from "./utilidades";

// ───────── Mis productos ─────────
export function MisProductos({ ir }: { ir: Ir }) {
  const { datos, error, cargando, recargar } = useLista<Asignacion>("/api/asignaciones", ["asignaciones"]);
  const [emitir, setEmitir] = useState<Asignacion | null>(null);
  const [emitido, setEmitido] = useState<{ e: Emision; producto: string; cliente: string } | null>(null);

  const total = (datos ?? []).filter((a) => a.estado === "ACTIVA").reduce((s, a) => ({ usado: s.usado + a.cupoUsado, total: s.total + a.cupoTotal }), { usado: 0, total: 0 });

  return (
    <div className="flex flex-col gap-4">
      {datos && datos.length > 0 && (
        <Tarjeta className="flex items-center justify-between gap-4">
          <div><p className="text-xs font-semibold uppercase tracking-wider text-muted">Cupo total asignado a tu cuenta</p><p className="mt-1 font-mono text-2xl font-bold tnum">{total.usado} <span className="text-base font-medium text-muted">/ {total.total}</span></p></div>
          <div className="w-32"><BarraCupo usado={total.usado} total={total.total} mostrarTexto={false} /></div>
        </Tarjeta>
      )}
      {cargando && !datos && <Esqueletos />}
      {error && <ErrorCarga mensaje={error} onReintentar={recargar} />}
      {datos && datos.length === 0 && <Vacio titulo="El administrador todavía no te asignó ningún producto." texto="Cuando te asignen uno, aparecerá aquí para que puedas emitir accesos." />}
      <div className="grid gap-3 md:grid-cols-2">
        {datos?.map((a) => {
          const libres = a.cupoTotal - a.cupoUsado;
          const activa = a.estado === "ACTIVA";
          const razon = !activa ? "No puedes emitir en este producto." : libres <= 0 ? "Cupo agotado." : null;
          return (
            <Tarjeta key={a.id} className={`flex flex-col gap-4 ${!activa ? "opacity-90" : ""}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0"><h3 className="truncate text-[17px] font-semibold tracking-tight">{a.productoNombre}</h3><p className="truncate font-mono text-xs text-muted">{a.productoSlug}</p></div>
                <Estado estado={a.estado} />
              </div>
              <BarraCupo usado={a.cupoUsado} total={a.cupoTotal} />
              <div className="flex items-center gap-2 text-xs text-muted"><CalendarClock className="size-4" aria-hidden />Vence: <span className="font-medium text-texto">{a.vence ? fecha(a.vence) : "Vitalicio"}</span></div>
              <Boton ancho disabled={Boolean(razon)} onClick={() => setEmitir(a)}><PlusCircle className="size-5" aria-hidden />{razon ?? "Emitir acceso"}</Boton>
            </Tarjeta>
          );
        })}
      </div>
      {datos && datos.length > 0 && <div className="text-center"><Boton variante="fantasma" onClick={() => ir("mis-accesos")}>Ver mis accesos emitidos</Boton></div>}

      {emitir && <DialogoEmitir asignacion={emitir} onCerrar={() => setEmitir(null)} onEmitido={(e, cliente) => { setEmitido({ e, producto: emitir.productoNombre, cliente }); setEmitir(null); recargar(); }} />}
      {emitido && <DialogoAccesoEmitido emision={emitido.e} producto={emitido.producto} cliente={emitido.cliente} onCerrar={() => setEmitido(null)} />}
    </div>
  );
}

// ───────── Mis accesos ─────────
const POR_PAGINA = 10;
type FiltroEstado = "todos" | "ACTIVA" | "ACTIVANDO" | "SUSPENDIDA" | "REVOCADA";

export function MisAccesos({ ir, filtroInicial }: { ir: Ir; filtroInicial?: string }) {
  const { datos, error, cargando, recargar } = useLista<Concesion>("/api/concesiones", ["concesiones"]);
  const [filtro, setFiltro] = useState<FiltroEstado>((["ACTIVA", "ACTIVANDO", "SUSPENDIDA", "REVOCADA"].includes(filtroInicial ?? "") ? filtroInicial : "todos") as FiltroEstado);
  const [q, setQ] = useState("");
  const [visibles, setVisibles] = useState(POR_PAGINA);
  const [sel, setSel] = useState<SeleccionAcceso | null>(null);

  const lista = datos ?? [];
  const cuenta = (e: FiltroEstado) => (e === "todos" ? lista.length : lista.filter((c) => c.estado === e).length);
  const filtrados = useMemo(() => {
    const t = q.trim().toLowerCase();
    return lista.filter((c) => (filtro === "todos" || c.estado === filtro) && (!t || (c.titular ?? "").toLowerCase().includes(t) || c.productoSlug.toLowerCase().includes(t)));
  }, [lista, filtro, q]);

  return (
    <div className="flex flex-col gap-4">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <input aria-label="Buscar por cliente o producto" className={`${claseInput} pl-9`} placeholder="Buscar por cliente o producto…" value={q} onChange={(e) => { setQ(e.target.value); setVisibles(POR_PAGINA); }} />
      </div>
      <Pildoras<FiltroEstado> valor={filtro} onCambiar={(v) => { setFiltro(v); setVisibles(POR_PAGINA); }} opciones={[
        { valor: "todos", etiqueta: "Todos", n: cuenta("todos") }, { valor: "ACTIVA", etiqueta: "Activos", n: cuenta("ACTIVA") },
        { valor: "ACTIVANDO", etiqueta: "Activando", n: cuenta("ACTIVANDO") }, { valor: "SUSPENDIDA", etiqueta: "Suspendidos", n: cuenta("SUSPENDIDA") }, { valor: "REVOCADA", etiqueta: "Revocados", n: cuenta("REVOCADA") },
      ]} />

      {cargando && !datos && <Esqueletos />}
      {error && <ErrorCarga mensaje={error} onReintentar={recargar} />}
      {datos && lista.length === 0 && <Vacio titulo="Aún no emitiste ningún acceso." accion={<Boton onClick={() => ir("mis-productos")}>Ir a Mis productos</Boton>} />}
      {datos && lista.length > 0 && filtrados.length === 0 && <Vacio titulo="Ningún acceso coincide con tu búsqueda." />}

      <div className="grid gap-3 md:grid-cols-2">
        {filtrados.slice(0, visibles).map((c) => {
          const cliente = c.titular ?? "(Sin titular)";
          return (
            <Tarjeta key={c.id} className="flex flex-col gap-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3"><Avatar nombre={c.titular} />
                  <div className="min-w-0"><p className={`truncate font-semibold ${c.titular ? "" : "text-muted"}`}>{cliente}</p><p className="truncate font-mono text-xs text-muted">{c.productoSlug}</p></div></div>
                <Estado estado={c.estado} />
              </div>
              <dl className="grid grid-cols-2 gap-3 text-xs"><div><dt className="text-muted">Emitido</dt><dd className="font-medium">{fecha(c.creadoEn)}</dd></div><div><dt className="text-muted">Vence</dt><dd className="font-medium">{c.vence ? fecha(c.vence) : "Vitalicio"}</dd></div></dl>
              {c.estado === "ACTIVANDO" && <p className="rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn-text">Se está confirmando con el validador (normalmente segundos). El cliente ya puede entrar.</p>}
              {c.puedeSuspender && (c.estado === "ACTIVA" || !["REVOCADA", "VENCIDA"].includes(c.estado)) && (
                <div className="flex flex-wrap gap-2">
                  {c.estado === "ACTIVA" && <Boton chico variante="secundario" className="flex-1" onClick={() => setSel({ tipo: "suspender", concesion: c })}><PauseCircle className="size-4" aria-hidden />Suspender</Boton>}
                  {!["REVOCADA", "VENCIDA"].includes(c.estado) && <Boton chico className="flex-1" onClick={() => setSel({ tipo: "pin", concesion: c })}><KeyRound className="size-4" aria-hidden />Nuevo PIN</Boton>}
                </div>
              )}
            </Tarjeta>
          );
        })}
      </div>
      {filtrados.length > 0 && (
        <div className="flex flex-col items-center gap-2 text-xs text-muted">
          <span>Mostrando {Math.min(visibles, filtrados.length)} de {filtrados.length} accesos emitidos</span>
          {visibles < filtrados.length && <Boton variante="secundario" onClick={() => setVisibles((v) => v + POR_PAGINA)}>Cargar más</Boton>}
        </div>
      )}
      <p className="flex items-center justify-center gap-1.5 pb-2 text-center text-xs text-muted"><Send className="size-3.5" aria-hidden />Para entregar un acceso nuevo ve a “Mis productos”.</p>

      <DialogosDeAcceso sel={sel} cliente={(c) => c.titular ?? "(Sin titular)"} onCerrar={() => setSel(null)} onHecho={recargar} />
    </div>
  );
}
