"use client";
import { AlertTriangle, Check, RefreshCw, RotateCcw, X } from "lucide-react";
import { useState } from "react";
import { llamar, mensajeDe } from "./api";
import type { ComprobantePendiente, DatosVentasPanel, PedidoVentaPanel, ReembolsoPanel } from "./tipos";
import { Aviso, Boton, Campo, ErrorCarga, Esqueletos, Tarjeta, Vacio, claseInput } from "./ui";
import { bs, fechaHora, useDato } from "./utilidades";

export function VentasPanel() {
  const { datos, error, cargando, recargar } = useDato<DatosVentasPanel>("/api/ventas/pedidos", ["pedidos", "concesiones"]);
  const [tab, setTab] = useState<"revisar" | "pedidos" | "reembolsos">("revisar");
  const [motivoRechazo, setMotivoRechazo] = useState<Record<number, string>>({});
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tipo: "ok" | "error"; texto: string } | null>(null);
  const [pedidoAbierto, setPedidoAbierto] = useState<string | null>(null);
  const [motivoRep, setMotivoRep] = useState("");
  const [reemSel, setReemSel] = useState<Record<string, { entregas: string[]; montoBs: string; nota: string }>>({});

  async function aprobar(c: ComprobantePendiente) {
    if (!window.confirm(`¿Entraron ${bs(c.totalCentavos)} a tu cuenta por el pedido ${c.pedidoCodigo}? Al aprobar se envían los accesos al cliente.`)) return;
    setOcupado(`ap-${c.id}`); setMsg(null);
    try {
      const r = await llamar<{ codigo: string; unidades: number }>("POST", `/api/ventas/comprobantes/${c.id}`, { accion: "aprobar" });
      setMsg({ tipo: "ok", texto: `Pedido ${r.codigo} aprobado: se emitieron ${r.unidades} acceso(s).` });
      recargar();
    } catch (e) { setMsg({ tipo: "error", texto: mensajeDe(e) }); } finally { setOcupado(null); }
  }

  async function rechazar(c: ComprobantePendiente) {
    const motivo = (motivoRechazo[c.id] ?? "").trim();
    if (motivo.length < 3) { setMsg({ tipo: "error", texto: "Escribe el motivo del rechazo (mínimo 3 caracteres)." }); return; }
    setOcupado(`re-${c.id}`); setMsg(null);
    try {
      await llamar("POST", `/api/ventas/comprobantes/${c.id}`, { accion: "rechazar", motivo });
      setMsg({ tipo: "ok", texto: `Comprobante del pedido ${c.pedidoCodigo} rechazado.` });
      recargar();
    } catch (e) { setMsg({ tipo: "error", texto: mensajeDe(e) }); } finally { setOcupado(null); }
  }

  async function reponer(entregaId: string, tipo: "reponer_enlace" | "reponer_pin") {
    if (motivoRep.trim().length < 3) { setMsg({ tipo: "error", texto: "Indica el motivo para reponer." }); return; }
    setOcupado(`rep-${entregaId}`); setMsg(null);
    try {
      await llamar("POST", `/api/ventas/entregas/${entregaId}`, { accion: tipo, motivo: motivoRep.trim() });
      setMotivoRep("");
      setMsg({ tipo: "ok", texto: tipo === "reponer_enlace" ? "Acceso repuesto (el enlace anterior quedó revocado)." : "PIN regenerado y encolado para envío." });
      recargar();
    } catch (e) { setMsg({ tipo: "error", texto: mensajeDe(e) }); } finally { setOcupado(null); }
  }

  async function iniciarReem(p: PedidoVentaPanel) {
    const motivo = window.prompt(`Motivo del reembolso del pedido ${p.codigo}`)?.trim();
    if (!motivo) return;
    setOcupado(`ini-${p.id}`); setMsg(null);
    try {
      await llamar("POST", "/api/ventas/reembolsos", { pedido_id: p.id, motivo });
      setTab("reembolsos");
      recargar();
    } catch (e) { setMsg({ tipo: "error", texto: mensajeDe(e) }); } finally { setOcupado(null); }
  }

  async function resolverReem(r: ReembolsoPanel, accion: "aprobar" | "rechazar") {
    const st = reemSel[r.id] ?? { entregas: r.entregas.map((e) => e.id), montoBs: String(r.totalCentavos / 100), nota: "" };
    if (accion === "aprobar" && !window.confirm(`Se registrará una devolución de Bs ${st.montoBs} y ${st.entregas.length} acceso(s) dejarán de funcionar. El dinero lo devuelves tú. ¿Continuar?`)) return;
    setOcupado(`reem-${r.id}`); setMsg(null);
    try {
      await llamar("POST", `/api/ventas/reembolsos/${r.id}`, accion === "aprobar"
        ? { accion: "aprobar", entregas_ids: st.entregas, monto_centavos: Math.round(Number(st.montoBs) * 100), nota: st.nota }
        : { accion: "rechazar", nota: st.nota });
      setMsg({ tipo: "ok", texto: accion === "aprobar" ? `Reembolso de ${r.pedidoCodigo} aprobado.` : `Reembolso de ${r.pedidoCodigo} rechazado.` });
      recargar();
    } catch (e) { setMsg({ tipo: "error", texto: mensajeDe(e) }); } finally { setOcupado(null); }
  }

  const porRevisar = datos?.porRevisar ?? [];
  const pedidos = datos?.pedidos ?? [];
  const reembolsos = datos?.reembolsos ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-primary-strong">Ventas por WhatsApp</p>
          <h1 className="text-2xl font-bold tracking-tight">Ventas y comprobantes</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Boton chico variante={tab === "revisar" ? "primario" : "secundario"} onClick={() => setTab("revisar")}>Por revisar ({porRevisar.length})</Boton>
          <Boton chico variante={tab === "pedidos" ? "primario" : "secundario"} onClick={() => setTab("pedidos")}>Pedidos ({pedidos.length})</Boton>
          <Boton chico variante={tab === "reembolsos" ? "primario" : "secundario"} onClick={() => setTab("reembolsos")}>Reembolsos ({reembolsos.filter((r) => r.estado === "solicitado").length})</Boton>
        </div>
      </div>

      {msg && <Aviso tipo={msg.tipo} onCerrar={() => setMsg(null)}>{msg.texto}</Aviso>}
      {cargando && !datos && <Esqueletos n={3} />}
      {error && <ErrorCarga mensaje={error} onReintentar={recargar} />}

      {tab === "revisar" && datos && (
        porRevisar.length === 0
          ? <Tarjeta><Vacio titulo="No hay comprobantes por revisar." texto="Cuando un cliente envíe su comprobante aparecerá aquí al instante." /></Tarjeta>
          : <div className="space-y-4">
              {porRevisar.map((c) => (
                <Tarjeta key={c.id} className="grid gap-4 lg:grid-cols-[320px_1fr]">
                  <div className="overflow-hidden rounded-lg border border-borde bg-soft">
                    <img src={`/api/ventas/comprobantes/${c.id}`} alt={`Comprobante ${c.pedidoCodigo}`} className="max-h-96 w-full object-contain" />
                  </div>
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div>
                        <h2 className="text-lg font-bold">{c.pedidoCodigo} · {bs(c.totalCentavos)}</h2>
                        <p className="text-xs text-muted">{c.clienteNombre ?? "Sin nombre"} · {c.clienteCanal} · {fechaHora(c.creadoEn)}</p>
                      </div>
                    </div>
                    {c.datosLeidos && (
                      <div className="rounded-lg bg-soft p-3 text-xs">
                        <p className="font-semibold">Datos leídos del comprobante:</p>
                        <p>Monto: {c.datosLeidos.montoBs != null ? `Bs ${c.datosLeidos.montoBs}` : "—"} · Operación: {c.datosLeidos.nroOperacion ?? "—"} · Destinatario: {c.datosLeidos.destinatario ?? "—"} · Fecha: {c.datosLeidos.fechaOperacion ?? "—"}</p>
                      </div>
                    )}
                    {c.alertas.length > 0 && (
                      <div className="rounded-lg border border-warn/40 bg-warn-soft p-3 text-xs text-warn-text">
                        <p className="mb-1 flex items-center gap-1.5 font-semibold"><AlertTriangle className="size-4" aria-hidden />Alertas</p>
                        <ul className="list-disc pl-4">{c.alertas.map((a, i) => <li key={i}>{a}</li>)}</ul>
                      </div>
                    )}
                    <Campo etiqueta="Motivo (solo si rechazas)">
                      {(id) => <input id={id} className={claseInput} value={motivoRechazo[c.id] ?? ""} onChange={(e) => setMotivoRechazo((m) => ({ ...m, [c.id]: e.target.value }))} placeholder="Ej.: Monto incompleto o foto borrosa" />}
                    </Campo>
                    <div className="mt-auto flex flex-wrap gap-2">
                      <Boton cargando={ocupado === `ap-${c.id}`} onClick={() => aprobar(c)}><Check className="size-4" aria-hidden />Aprobar y emitir accesos</Boton>
                      <Boton variante="peligro-suave" cargando={ocupado === `re-${c.id}`} onClick={() => rechazar(c)}><X className="size-4" aria-hidden />Rechazar</Boton>
                    </div>
                  </div>
                </Tarjeta>
              ))}
            </div>
      )}

      {tab === "pedidos" && datos && (
        pedidos.length === 0
          ? <Tarjeta><Vacio titulo="Aún no hay pedidos." texto="Los pedidos creados desde WhatsApp aparecerán aquí." /></Tarjeta>
          : <div className="space-y-3">
              {pedidos.map((p: PedidoVentaPanel) => {
                const abierto = pedidoAbierto === p.id;
                return (
                  <Tarjeta key={p.id}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold">{p.codigo} · {bs(p.totalCentavos)} <span className="ml-2 rounded bg-soft px-2 py-0.5 text-xs font-medium">{p.pedidoEstado} / {p.pagoEstado}</span></p>
                        <p className="text-xs text-muted">{p.clienteNombre ?? "Sin nombre"} · {p.clienteCanal} · {fechaHora(p.creadoEn)}</p>
                      </div>
                      <Boton chico variante="secundario" onClick={() => setPedidoAbierto(abierto ? null : p.id)}>{abierto ? "Ocultar" : "Ver detalle"}</Boton>
                    </div>
                    {abierto && (
                      <div className="mt-4 space-y-3 border-t border-borde pt-3 text-sm">
                        <div>
                          <p className="font-semibold">Ítems</p>
                          <ul className="mt-1 space-y-1 text-xs text-muted">
                            {p.items.map((it) => <li key={it.id}>{it.cantidad} × {it.nombre} ({bs(it.precioCentavos)} c/u)</li>)}
                          </ul>
                        </div>
                        {p.pagoEstado === "pagado" && <Boton chico variante="peligro-suave" cargando={ocupado === `ini-${p.id}`} onClick={() => iniciarReem(p)}>Hacer un reembolso</Boton>}
                        {p.entregas.length > 0 && (
                          <div className="space-y-2">
                            <p className="font-semibold">Entregas ({p.entregas.length})</p>
                            <p className="text-xs text-warn-text">Al reponer un enlace, el acceso anterior deja de funcionar (en tarjetas navideñas el comprador empieza una tarjeta nueva; el enlace ya regalado sigue vivo).</p>
                            <input className={claseInput} value={motivoRep} onChange={(e) => setMotivoRep(e.target.value)} placeholder="Motivo de reposición (ej.: cliente perdió enlace o PIN)" />
                            <div className="space-y-2">
                              {p.entregas.map((en) => (
                                <div key={en.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-soft p-2.5 text-xs">
                                  <span>Unidad #{en.unidad} · estado: <b>{en.estado}</b></span>
                                  {en.estado !== "anulada" && p.pagoEstado === "pagado" && (
                                    <div className="flex gap-2">
                                      <Boton chico variante="secundario" cargando={ocupado === `rep-${en.id}`} onClick={() => reponer(en.id, "reponer_pin")}><RefreshCw className="size-3.5" aria-hidden />Reponer PIN</Boton>
                                      <Boton chico variante="aviso" cargando={ocupado === `rep-${en.id}`} onClick={() => reponer(en.id, "reponer_enlace")}><RotateCcw className="size-3.5" aria-hidden />Reponer acceso</Boton>
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </Tarjeta>
                );
              })}
            </div>
      )}

      {tab === "reembolsos" && datos && (
        reembolsos.length === 0
          ? <Tarjeta><Vacio titulo="No hay solicitudes de reembolso." texto="Cuando un cliente pida reembolso aparecerá aquí." /></Tarjeta>
          : <div className="space-y-3">
              {reembolsos.map((r) => {
                const st = reemSel[r.id] ?? { entregas: r.entregas.map((e) => e.id), montoBs: String(r.totalCentavos / 100), nota: "" };
                return (
                  <Tarjeta key={r.id} className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold">{r.pedidoCodigo} · {r.estado} · total pagado {bs(r.totalCentavos)}</p>
                        <p className="text-xs text-muted">{r.clienteNombre ?? "Sin nombre"} · {fechaHora(r.creadoEn)}</p>
                      </div>
                    </div>
                    <p className="text-sm">Motivo: {r.motivo}</p>
                    {r.estado === "solicitado" && (
                      <div className="space-y-3 border-t border-borde pt-3">
                        <div className="flex flex-wrap gap-3 text-xs">
                          {r.entregas.map((en) => {
                            const marcado = st.entregas.includes(en.id);
                            return (
                              <label key={en.id} className="flex items-center gap-1.5 rounded bg-soft px-2.5 py-1">
                                <input type="checkbox" checked={marcado} onChange={() => {
                                  const next = marcado ? st.entregas.filter((x) => x !== en.id) : [...st.entregas, en.id];
                                  setReemSel((prev) => ({ ...prev, [r.id]: { ...st, entregas: next } }));
                                }} />
                                Unidad #{en.unidad} ({en.estado})
                              </label>
                            );
                          })}
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <Campo etiqueta="Monto a devolver (Bs)">
                            {(id) => <input id={id} type="number" step="0.01" className={claseInput} value={st.montoBs} onChange={(e) => setReemSel((prev) => ({ ...prev, [r.id]: { ...st, montoBs: e.target.value } }))} />}
                          </Campo>
                          <Campo etiqueta="Referencia / nota">
                            {(id) => <input id={id} className={claseInput} value={st.nota} onChange={(e) => setReemSel((prev) => ({ ...prev, [r.id]: { ...st, nota: e.target.value } }))} placeholder="Nro. de transferencia o nota" />}
                          </Campo>
                        </div>
                        <div className="flex gap-2">
                          <Boton cargando={ocupado === `reem-${r.id}`} onClick={() => resolverReem(r, "aprobar")}>Aprobar reembolso</Boton>
                          <Boton variante="peligro-suave" cargando={ocupado === `reem-${r.id}`} onClick={() => resolverReem(r, "rechazar")}>Rechazar</Boton>
                        </div>
                      </div>
                    )}
                  </Tarjeta>
                );
              })}
            </div>
      )}
    </div>
  );
}
