"use client";
import { ArrowRight, ClipboardCheck, Hourglass, PauseCircle, PieChart, Plus, RefreshCw, Search, ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { DialogosDeAcceso, type SeleccionAcceso } from "./accesos-comun";
import { llamar, mensajeDe } from "./api";
import { DialogoAccesoEmitido, DialogoAsignacionAccion, DialogoCupo, DialogoEmitir, DialogoEmitirDirecto, DialogoReponer } from "./dialogos";
import type { Asignacion, Auditoria, Concesion, Emision, Ir, Producto, Vendedor } from "./tipos";
import { Avatar, Aviso, BarraCupo, Boton, Campo, ErrorCarga, Esqueletos, Estado, Paginacion, Pildoras, Tarjeta, Vacio, claseInput } from "./ui";
import { fecha, hace, porcentaje, useLista } from "./utilidades";

const Titulo = ({ etiqueta, titulo, texto, derecha }: { etiqueta: string; titulo: string; texto?: string; derecha?: React.ReactNode }) => (
  <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
    <div className="min-w-0"><p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-primary-strong">{etiqueta}</p><h1 className="text-2xl font-bold tracking-tight md:text-[28px] md:leading-9">{titulo}</h1>{texto && <p className="mt-1 max-w-2xl text-sm text-muted">{texto}</p>}</div>
    {derecha}
  </div>
);

// ───────── Resumen ─────────
export function Resumen({ ir }: { ir: Ir }) {
  const asig = useLista<Asignacion>("/api/asignaciones", ["asignaciones"]);
  const con = useLista<Concesion>("/api/concesiones", ["concesiones"]);
  const ven = useLista<Vendedor>("/api/vendedores", ["vendedores"]);
  const [aud, setAud] = useState<Auditoria | null>(null);
  const [errAud, setErrAud] = useState<string | null>(null);
  const [ahora, setAhora] = useState(() => Date.now());

  const cargarAud = () => llamar<Auditoria>("GET", "/api/auditoria").then((d) => { setAud(d); setErrAud(null); }).catch((e) => setErrAud(mensajeDe(e)));
  useEffect(() => { void cargarAud(); }, []);
  // Auto-refresco real cada 30 s
  const { recargar: ra } = asig, { recargar: rc } = con;
  useEffect(() => {
    const t = setInterval(() => { ra(); rc(); void cargarAud(); setAhora(Date.now()); }, 30_000);
    return () => clearInterval(t);
  }, [ra, rc]);

  const listaA = asig.datos ?? [], listaC = con.datos ?? [];
  const pocoCupo = listaA.filter((a) => a.estado === "ACTIVA" && a.cupoTotal > 0 && porcentaje(a.cupoUsado, a.cupoTotal) >= 90);
  const atascadas = listaC.filter((c) => c.estado === "ACTIVANDO" && ahora - new Date(c.creadoEn).getTime() > 300_000);
  const suspendidos = listaC.filter((c) => c.estado === "SUSPENDIDA");
  const nombreVend = (id: string) => ven.datos?.find((v) => v.id === id)?.nombre ?? "—";

  const porProducto = useMemo(() => {
    const m = new Map<string, { nombre: string; usado: number; total: number }>();
    for (const a of listaA.filter((x) => x.estado !== "RETIRADA")) {
      const e = m.get(a.productoSlug) ?? { nombre: a.productoNombre, usado: 0, total: 0 };
      e.usado += a.cupoUsado; e.total += a.cupoTotal; m.set(a.productoSlug, e);
    }
    return [...m.values()].sort((x, y) => porcentaje(y.usado, y.total) - porcentaje(x.usado, x.total));
  }, [listaA]);

  const tarjetas = [
    { n: pocoCupo.length, titulo: pocoCupo.length === 1 ? "Asignación con poco cupo" : "Asignaciones con poco cupo", texto: pocoCupo.length ? pocoCupo.slice(0, 2).map((a) => a.productoNombre).join(" y ") + " superan el 90 % de uso." : "Ninguna asignación está cerca de agotarse.", etiqueta: pocoCupo.length ? "Atención" : "Todo bien", tono: pocoCupo.length ? "warn" : "ok", icono: ClipboardCheck, enlace: "Gestionar cupos", destino: () => ir("asignaciones") },
    { n: atascadas.length, titulo: atascadas.length === 1 ? "Acceso en “ACTIVANDO”" : "Accesos en “ACTIVANDO”", texto: atascadas.length ? "Llevan más de 5 minutos sin confirmarse con el validador." : "Ninguno lleva más de 5 minutos sin confirmarse.", etiqueta: "> 5 min", tono: atascadas.length ? "warn" : "ok", icono: Hourglass, enlace: "Revisar accesos", destino: () => ir("accesos", { estado: "ACTIVANDO" }) },
    { n: suspendidos.length, titulo: suspendidos.length === 1 ? "Acceso suspendido" : "Accesos suspendidos", texto: "Pausados por vendedores o por revisión administrativa.", etiqueta: "En pausa", tono: "neutro", icono: PauseCircle, enlace: "Ver suspendidos", destino: () => ir("accesos", { estado: "SUSPENDIDA" }) },
  ] as const;
  const tono = { warn: "border-t-warn bg-warn-soft text-warn-text", ok: "border-t-ok bg-ok-soft text-ok-text", neutro: "border-t-borde bg-soft text-muted" } as const;

  return (
    <div>
      <Titulo etiqueta="Centro de operaciones" titulo="Panel de control operativo" texto="Un vistazo a cupos, accesos que requieren atención y la integridad de la auditoría." derecha={
        <div className="flex items-center gap-3"><span className="hidden items-center gap-1.5 text-xs text-muted sm:flex"><RefreshCw className="size-3.5" aria-hidden />Se actualiza cada 30 s</span>
          <Boton onClick={() => ir("accesos")}><Plus className="size-4" aria-hidden />Emitir acceso</Boton></div>} />
      {(asig.error || con.error) && <div className="mb-4"><ErrorCarga mensaje={asig.error ?? con.error ?? ""} onReintentar={() => { asig.recargar(); con.recargar(); }} /></div>}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {tarjetas.map((t) => (
          <Tarjeta key={t.titulo} className={`flex flex-col gap-3 border-t-4 ${tono[t.tono].split(" ")[0]}`}>
            <div className="flex items-center justify-between"><span className={`flex size-9 items-center justify-center rounded-lg ${tono[t.tono].split(" ").slice(1).join(" ")}`}><t.icono className="size-5" aria-hidden /></span><span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${tono[t.tono].split(" ").slice(1).join(" ")}`}>{t.etiqueta}</span></div>
            <p className="text-xl font-semibold leading-7 tracking-tight"><span className="tnum">{t.n}</span> {t.titulo}</p>
            <p className="flex-1 text-[13px] text-muted">{t.texto}</p>
            <button onClick={t.destino} className="inline-flex items-center gap-1 self-start text-[13px] font-semibold text-primary-strong hover:underline">{t.enlace}<ArrowRight className="size-4" aria-hidden /></button>
          </Tarjeta>
        ))}
        <Tarjeta className={`flex flex-col gap-3 border-t-4 ${aud?.cadena.ok === false ? "border-t-bad" : "border-t-ok"}`}>
          <div className="flex items-center justify-between"><span className={`flex size-9 items-center justify-center rounded-lg ${aud?.cadena.ok === false ? "bg-bad-soft text-bad-text" : "bg-ok-soft text-ok-text"}`}><ShieldCheck className="size-5" aria-hidden /></span><span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${aud?.cadena.ok === false ? "bg-bad-soft text-bad-text" : "bg-ok-soft text-ok-text"}`}>{aud?.cadena.ok === false ? "ROTA" : "Verificado"}</span></div>
          <p className="text-xl font-semibold leading-7 tracking-tight">{errAud ? "Auditoría no disponible" : !aud ? "Verificando…" : aud.cadena.ok ? `Cadena íntegra (${aud.cadena.filas} reg.)` : `Cadena ROTA en #${aud.cadena.enId}`}</p>
          <p className="flex-1 text-[13px] text-muted">{errAud ?? (aud?.cadena.ok === false ? "Posible manipulación del registro: avisa al responsable de seguridad." : "Cada registro incluye el hash del anterior: alterar uno rompería la cadena.")}</p>
          <button onClick={() => ir("auditoria")} className="inline-flex items-center gap-1 self-start text-[13px] font-semibold text-primary-strong hover:underline">Ver registro de auditoría<ArrowRight className="size-4" aria-hidden /></button>
        </Tarjeta>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[1fr_340px]">
        <Tarjeta className="!p-0">
          <div className="flex items-center justify-between p-5 pb-3"><h2 className="text-lg font-semibold tracking-tight">Actividad de emisión reciente</h2><button onClick={() => ir("accesos")} className="text-[13px] font-semibold text-primary-strong hover:underline">Ver todos</button></div>
          {con.cargando && !con.datos ? <div className="p-5"><Esqueletos n={3} /></div> : listaC.length === 0 ? <div className="p-5"><Vacio titulo="Aún no se emitió ningún acceso." /></div> : (
            <ul className="divide-y divide-borde">
              {listaC.slice(0, 5).map((c) => (
                <li key={c.id} className="flex items-center gap-3 px-5 py-3"><Avatar nombre={c.titular} />
                  <div className="min-w-0 flex-1"><p className={`truncate font-semibold ${c.titular ? "" : "text-muted"}`}>{c.titular ?? "(Sin titular)"}</p><p className="truncate text-xs text-muted"><span className="font-mono">{c.productoSlug}</span> · {nombreVend(c.vendedorId)} · {hace(c.creadoEn, ahora)}</p></div>
                  <Estado estado={c.estado} /></li>
              ))}
            </ul>
          )}
        </Tarjeta>
        <Tarjeta>
          <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-semibold tracking-tight">Cupos globales</h2><span className="text-xs text-muted">Uso vs. límite</span></div>
          {asig.cargando && !asig.datos ? <Esqueletos n={2} /> : porProducto.length === 0 ? <p className="text-sm text-muted">Sin asignaciones todavía.</p> : (
            <ul className="flex flex-col gap-3">{porProducto.map((p) => (
              <li key={p.nombre} className="rounded-lg bg-soft p-3"><p className="mb-1.5 truncate text-sm font-semibold">{p.nombre}</p><BarraCupo usado={p.usado} total={p.total} /></li>
            ))}</ul>
          )}
        </Tarjeta>
      </div>
    </div>
  );
}

// ───────── Asignaciones ─────────
type Dlg = { tipo: "emitir" | "cupo" | "reponer" | "suspender" | "reactivar" | "retirar"; a: Asignacion };
type FiltroAsig = "todas" | "ACTIVA" | "SUSPENDIDA" | "RETIRADA";

export function Asignaciones({ filtro }: { filtro?: { vendedorId?: string } }) {
  const asig = useLista<Asignacion>("/api/asignaciones", ["asignaciones"]);
  const prod = useLista<Producto>("/api/productos", ["productos"]);
  const ven = useLista<Vendedor>("/api/vendedores", ["vendedores"]);
  const [f, setF] = useState<FiltroAsig>("todas");
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [emitido, setEmitido] = useState<{ e: Emision; producto: string; cliente: string } | null>(null);
  const [vence, setVence] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const lista = (asig.datos ?? []).filter((a) => !filtro?.vendedorId || a.vendedorId === filtro.vendedorId);
  const cuenta = (e: FiltroAsig) => (e === "todas" ? lista.length : lista.filter((a) => a.estado === e).length);
  const vista = lista.filter((a) => f === "todas" || a.estado === f);

  async function crear(ev: React.FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const form = ev.currentTarget, d = new FormData(form);
    setEnviando(true); setError(null); setOk(null);
    try {
      await llamar("POST", "/api/asignaciones", { producto_id: String(d.get("producto")), vendedor_id: String(d.get("vendedor")), cupo_total: Number(d.get("cupo")), vence: vence ? new Date(vence).toISOString() : null });
      form.reset(); setVence(""); setOk("Producto asignado."); asig.recargar();
    } catch (e) { setError(mensajeDe(e)); } finally { setEnviando(false); }
  }
  const acciones = (a: Asignacion) => (
    <div className="flex flex-wrap gap-1.5">
      {a.estado === "ACTIVA" && <Boton chico onClick={() => setDlg({ tipo: "emitir", a })} disabled={a.cupoUsado >= a.cupoTotal}>Emitir acceso</Boton>}
      {a.estado !== "RETIRADA" && <>
        <Boton chico variante="secundario" onClick={() => setDlg({ tipo: "cupo", a })}>Cupo</Boton>
        <Boton chico variante="secundario" onClick={() => setDlg({ tipo: "reponer", a })} disabled={a.cupoUsado === 0}>Reponer</Boton>
        {a.estado === "ACTIVA" ? <Boton chico variante="secundario" onClick={() => setDlg({ tipo: "suspender", a })}>Suspender</Boton> : <Boton chico variante="secundario" onClick={() => setDlg({ tipo: "reactivar", a })}>Reactivar</Boton>}
        <Boton chico variante="peligro-suave" onClick={() => setDlg({ tipo: "retirar", a })}>Retirar</Boton>
      </>}
    </div>
  );

  return (
    <div>
      <Titulo etiqueta="Cupos & licenciamiento" titulo="Asignaciones de productos a vendedores" texto="Define quién puede emitir qué, con qué cupo y hasta cuándo. Retirar o suspender una asignación no toca los accesos ya emitidos." />
      <Tarjeta className="mb-5">
        <h2 className="mb-4 flex items-center gap-2 text-lg font-semibold tracking-tight"><span className="flex size-8 items-center justify-center rounded-lg bg-primary-soft text-primary-strong"><PieChart className="size-4" aria-hidden /></span>Asignar producto a un vendedor</h2>
        <form onSubmit={crear} className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Campo etiqueta="Producto *">{(id) => <select id={id} name="producto" required className={claseInput}>{(prod.datos ?? []).filter((p) => p.estado === "ACTIVO").map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select>}</Campo>
          <Campo etiqueta="Vendedor *">{(id) => <select id={id} name="vendedor" required className={claseInput} defaultValue={filtro?.vendedorId}>{(ven.datos ?? []).filter((v) => v.estado === "ACTIVO").map((v) => <option key={v.id} value={v.id}>{v.nombre} ({v.usuario})</option>)}</select>}</Campo>
          <Campo etiqueta="Cupo" ayuda="Accesos que podrá emitir.">{(id) => <input id={id} name="cupo" type="number" min={0} defaultValue={10} required className={`${claseInput} font-mono`} />}</Campo>
          <Campo etiqueta="Vence (opcional)" ayuda="Fecha límite para emitir.">{(id) => <input id={id} type="date" className={claseInput} value={vence} onChange={(e) => setVence(e.target.value)} />}</Campo>
          <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-4">
            <Boton type="submit" cargando={enviando}><Plus className="size-4" aria-hidden />Asignar producto</Boton>
            {ok && <span role="status" className="text-sm text-ok-text">{ok}</span>}
          </div>
        </form>
        {error && <div className="mt-3"><Aviso tipo="error" onCerrar={() => setError(null)}>{error}</Aviso></div>}
      </Tarjeta>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <Pildoras<FiltroAsig> valor={f} onCambiar={setF} opciones={[{ valor: "todas", etiqueta: "Todas", n: cuenta("todas") }, { valor: "ACTIVA", etiqueta: "Activas", n: cuenta("ACTIVA") }, { valor: "SUSPENDIDA", etiqueta: "Suspendidas", n: cuenta("SUSPENDIDA") }, { valor: "RETIRADA", etiqueta: "Retiradas", n: cuenta("RETIRADA") }]} />
        {filtro?.vendedorId && <span className="rounded-full bg-primary-soft px-3 py-1 text-xs font-semibold text-primary-strong">Filtrado por vendedor</span>}
      </div>
      {asig.cargando && !asig.datos && <Esqueletos />}
      {asig.error && <ErrorCarga mensaje={asig.error} onReintentar={asig.recargar} />}
      {asig.datos && vista.length === 0 && <Vacio titulo="No hay asignaciones para mostrar." texto="Usa el formulario de arriba para asignar un producto a un vendedor." />}

      {vista.length > 0 && <>
        <Tarjeta className="hidden !p-0 md:block">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead><tr className="border-b border-borde text-[11px] uppercase tracking-wider text-muted"><th className="px-4 py-3 font-semibold">Producto</th><th className="px-4 py-3 font-semibold">Vendedor</th><th className="px-4 py-3 font-semibold">Cupo</th><th className="px-4 py-3 font-semibold">Vence</th><th className="px-4 py-3 font-semibold">Estado</th><th className="px-4 py-3 font-semibold">Acciones</th></tr></thead>
              <tbody className="divide-y divide-borde">{vista.map((a) => (
                <tr key={a.id} className="align-middle"><td className="px-4 py-3"><p className="font-semibold">{a.productoNombre}</p><p className="font-mono text-xs text-muted">{a.productoSlug}</p></td>
                  <td className="px-4 py-3"><span className="flex items-center gap-2"><Avatar nombre={a.vendedor} tam="sm" />{a.vendedor}</span></td>
                  <td className="px-4 py-3"><BarraCupo usado={a.cupoUsado} total={a.cupoTotal} /></td><td className="px-4 py-3 text-muted">{a.vence ? fecha(a.vence) : "Vitalicio"}</td>
                  <td className="px-4 py-3"><Estado estado={a.estado} /></td><td className="px-4 py-3">{acciones(a)}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </Tarjeta>
        <div className="grid grid-cols-1 gap-3 md:hidden">{vista.map((a) => (
          <Tarjeta key={a.id} className="flex flex-col gap-3"><div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="truncate font-semibold">{a.productoNombre}</p><p className="truncate text-xs text-muted">{a.vendedor} · <span className="font-mono">{a.productoSlug}</span></p></div><Estado estado={a.estado} /></div>
            <BarraCupo usado={a.cupoUsado} total={a.cupoTotal} /><p className="text-xs text-muted">Vence: {a.vence ? fecha(a.vence) : "Vitalicio"}</p>{acciones(a)}</Tarjeta>
        ))}</div>
      </>}

      {dlg?.tipo === "emitir" && <DialogoEmitir asignacion={dlg.a} onCerrar={() => setDlg(null)} onEmitido={(e, cliente) => { setEmitido({ e, producto: dlg.a.productoNombre, cliente }); setDlg(null); asig.recargar(); }} />}
      {dlg?.tipo === "cupo" && <DialogoCupo asignacion={dlg.a} onCerrar={() => setDlg(null)} onHecho={asig.recargar} />}
      {dlg?.tipo === "reponer" && <DialogoReponer asignacion={dlg.a} onCerrar={() => setDlg(null)} onHecho={asig.recargar} />}
      {(dlg?.tipo === "suspender" || dlg?.tipo === "reactivar" || dlg?.tipo === "retirar") && <DialogoAsignacionAccion asignacion={dlg.a} accion={dlg.tipo} onCerrar={() => setDlg(null)} onHecho={asig.recargar} />}
      {emitido && <DialogoAccesoEmitido emision={emitido.e} producto={emitido.producto} cliente={emitido.cliente} onCerrar={() => setEmitido(null)} />}
    </div>
  );
}

// ───────── Accesos (todos los vendedores) ─────────
type FiltroAcc = "todos" | "ACTIVA" | "ACTIVANDO" | "SUSPENDIDA" | "REVOCADA";
const POR_PAGINA = 10;

export function Accesos({ filtro }: { filtro?: { estado?: string } }) {
  const con = useLista<Concesion>("/api/concesiones", ["concesiones"]);
  const ven = useLista<Vendedor>("/api/vendedores", ["vendedores"]);
  const [f, setF] = useState<FiltroAcc>((["ACTIVA", "ACTIVANDO", "SUSPENDIDA", "REVOCADA"].includes(filtro?.estado ?? "") ? filtro!.estado : "todos") as FiltroAcc);
  const [q, setQ] = useState("");
  const [prodF, setProdF] = useState("");
  const [vendF, setVendF] = useState("");
  const [pag, setPag] = useState(1);
  const [sel, setSel] = useState<SeleccionAcceso | null>(null);
  const prod = useLista<Producto>("/api/productos", ["productos"]);
  const [directo, setDirecto] = useState(false);
  const [emitido, setEmitido] = useState<{ e: Emision; producto: string; cliente: string } | null>(null);

  const lista = con.datos ?? [];
  // Los accesos sin vendedor cuelgan de una cuenta interna que no viene en la lista de vendedores.
  const nombreVend = (id: string) => (ven.datos ? ven.datos.find((v) => v.id === id)?.nombre ?? "Directo (administrador)" : "—");
  const productos = [...new Set(lista.map((c) => c.productoSlug))];
  const cuenta = (e: FiltroAcc) => (e === "todos" ? lista.length : lista.filter((c) => c.estado === e).length);
  const vista = useMemo(() => {
    const t = q.trim().toLowerCase();
    return lista.filter((c) => (f === "todos" || c.estado === f) && (!prodF || c.productoSlug === prodF) && (!vendF || c.vendedorId === vendF) && (!t || (c.titular ?? "").toLowerCase().includes(t) || c.productoSlug.toLowerCase().includes(t)));
  }, [lista, f, q, prodF, vendF]);
  const pagina = vista.slice((pag - 1) * POR_PAGINA, pag * POR_PAGINA);

  const acciones = (c: Concesion) => (
    <div className="flex flex-wrap gap-1.5">
      {c.estado === "ACTIVA" && <Boton chico variante="secundario" onClick={() => setSel({ tipo: "suspender", concesion: c })}>Suspender</Boton>}
      {c.estado === "SUSPENDIDA" && <Boton chico variante="secundario" onClick={() => setSel({ tipo: "reactivar", concesion: c })}>Reactivar</Boton>}
      {!["REVOCADA", "VENCIDA"].includes(c.estado) && <Boton chico variante="secundario" onClick={() => setSel({ tipo: "pin", concesion: c })}>Nuevo PIN</Boton>}
      {c.estado !== "REVOCADA" && <Boton chico variante="peligro-suave" onClick={() => setSel({ tipo: "revocar", concesion: c })}>Revocar</Boton>}
    </div>
  );

  return (
    <div>
      <Titulo etiqueta="Control global" titulo="Accesos y concesiones emitidas" texto="Todos los accesos, directos y de vendedores. Suspender es reversible; revocar es definitivo y no devuelve el cupo."
        derecha={<Boton onClick={() => setDirecto(true)}><Plus className="size-4" aria-hidden />Emitir acceso</Boton>} />
      <Tarjeta className="mb-4 flex flex-col gap-3">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-[1fr_200px_200px]">
          <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden /><input aria-label="Buscar por cliente o producto" className={`${claseInput} pl-9`} placeholder="Buscar por cliente o producto…" value={q} onChange={(e) => { setQ(e.target.value); setPag(1); }} /></div>
          <select aria-label="Filtrar por producto" className={claseInput} value={prodF} onChange={(e) => { setProdF(e.target.value); setPag(1); }}><option value="">Todos los productos</option>{productos.map((p) => <option key={p} value={p}>{p}</option>)}</select>
          <select aria-label="Filtrar por vendedor" className={claseInput} value={vendF} onChange={(e) => { setVendF(e.target.value); setPag(1); }}><option value="">Todos los vendedores</option>{(ven.datos ?? []).map((v) => <option key={v.id} value={v.id}>{v.nombre}</option>)}</select>
        </div>
        <Pildoras<FiltroAcc> valor={f} onCambiar={(v) => { setF(v); setPag(1); }} opciones={[{ valor: "todos", etiqueta: "Todos", n: cuenta("todos") }, { valor: "ACTIVA", etiqueta: "Activos", n: cuenta("ACTIVA") }, { valor: "ACTIVANDO", etiqueta: "Activando", n: cuenta("ACTIVANDO") }, { valor: "SUSPENDIDA", etiqueta: "Suspendidos", n: cuenta("SUSPENDIDA") }, { valor: "REVOCADA", etiqueta: "Revocados", n: cuenta("REVOCADA") }]} />
      </Tarjeta>

      {con.cargando && !con.datos && <Esqueletos />}
      {con.error && <ErrorCarga mensaje={con.error} onReintentar={con.recargar} />}
      {con.datos && lista.length === 0 && <Vacio titulo="Aún no se emitió ningún acceso." />}
      {con.datos && lista.length > 0 && vista.length === 0 && <Vacio titulo="Ningún acceso coincide con los filtros." />}

      {pagina.length > 0 && <>
        <Tarjeta className="hidden !p-0 md:block">
          <div className="overflow-x-auto"><table className="w-full text-left text-sm">
            <thead><tr className="border-b border-borde text-[11px] uppercase tracking-wider text-muted"><th className="px-4 py-3 font-semibold">Cliente</th><th className="px-4 py-3 font-semibold">Producto</th><th className="px-4 py-3 font-semibold">Emitido por</th><th className="px-4 py-3 font-semibold">Emitido</th><th className="px-4 py-3 font-semibold">Vence</th><th className="px-4 py-3 font-semibold">Estado</th><th className="px-4 py-3 font-semibold">Acciones</th></tr></thead>
            <tbody className="divide-y divide-borde">{pagina.map((c) => (
              <tr key={c.id}><td className="px-4 py-3"><span className="flex items-center gap-2.5"><Avatar nombre={c.titular} tam="sm" /><span className={c.titular ? "font-semibold" : "text-muted"}>{c.titular ?? "(Sin titular)"}</span></span></td>
                <td className="px-4 py-3 font-mono text-xs">{c.productoSlug}</td><td className="px-4 py-3 text-muted">{nombreVend(c.vendedorId)}</td><td className="px-4 py-3 text-muted">{fecha(c.creadoEn)}</td><td className="px-4 py-3 text-muted">{c.vence ? fecha(c.vence) : "Vitalicio"}</td>
                <td className="px-4 py-3"><Estado estado={c.estado} /></td><td className="px-4 py-3">{acciones(c)}</td></tr>
            ))}</tbody></table></div>
          <Paginacion pagina={pag} total={vista.length} porPagina={POR_PAGINA} onCambiar={setPag} etiqueta="accesos" />
        </Tarjeta>
        <div className="grid grid-cols-1 gap-3 md:hidden">{pagina.map((c) => (
          <Tarjeta key={c.id} className="flex flex-col gap-3"><div className="flex items-start justify-between gap-2"><span className="flex min-w-0 items-center gap-2.5"><Avatar nombre={c.titular} /><span className="min-w-0"><span className={`block truncate font-semibold ${c.titular ? "" : "text-muted"}`}>{c.titular ?? "(Sin titular)"}</span><span className="block truncate font-mono text-xs text-muted">{c.productoSlug}</span></span></span><Estado estado={c.estado} /></div>
            <p className="text-xs text-muted">Emitido por {nombreVend(c.vendedorId)} · {fecha(c.creadoEn)} · Vence: {c.vence ? fecha(c.vence) : "Vitalicio"}</p>{acciones(c)}</Tarjeta>
        ))}<Paginacion pagina={pag} total={vista.length} porPagina={POR_PAGINA} onCambiar={setPag} etiqueta="accesos" /></div>
      </>}

      {directo && <DialogoEmitirDirecto productos={prod.datos ?? []} onCerrar={() => setDirecto(false)} onEmitido={(e, producto, cliente) => { setEmitido({ e, producto, cliente }); setDirecto(false); con.recargar(); }} />}
      {emitido && <DialogoAccesoEmitido emision={emitido.e} producto={emitido.producto} cliente={emitido.cliente} onCerrar={() => setEmitido(null)} />}
      <DialogosDeAcceso sel={sel} cliente={(c) => c.titular ?? "(Sin titular)"} onCerrar={() => setSel(null)} onHecho={con.recargar} />
    </div>
  );
}
