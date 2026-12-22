"use client";
import { AlertTriangle, CheckCircle2, Plus, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import { llamar, mensajeDe, subirFormulario } from "./api";
import type { FichaVentaPanel, NegocioPanelDatos, Producto } from "./tipos";
import { Aviso, Boton, Campo, ErrorCarga, Esqueletos, Tarjeta, claseInput } from "./ui";
import { useDato } from "./utilidades";

const DIAS = ["lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo"] as const;

export function NegocioPanel() {
  const { datos, error, cargando, recargar } = useDato<NegocioPanelDatos>("/api/ventas/negocio", ["ajustes", "productos"]);
  const [msg, setMsg] = useState<{ tipo: "ok" | "error"; texto: string } | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function guardarDatos(ev: React.FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const f = new FormData(ev.currentTarget);
    const horario: Record<string, Array<{ desde: string; hasta: string }>> = {};
    for (const d of DIAS) {
      const desde = String(f.get(`h_${d}_d`) ?? "").trim();
      const hasta = String(f.get(`h_${d}_h`) ?? "").trim();
      horario[d] = desde && hasta ? [{ desde, hasta }] : [];
    }
    setGuardando(true); setMsg(null);
    try {
      await llamar("POST", "/api/ventas/negocio", {
        nombre: String(f.get("nombre") ?? ""),
        rubro: String(f.get("rubro") ?? ""),
        descripcion: String(f.get("descripcion") ?? ""),
        ciudad: String(f.get("ciudad") ?? ""),
        sitio_web: String(f.get("sitio_web") ?? ""),
        trato: String(f.get("trato") ?? "usted"),
        horario,
      });
      setMsg({ tipo: "ok", texto: "Datos del negocio guardados." });
      recargar();
    } catch (e) { setMsg({ tipo: "error", texto: mensajeDe(e) }); } finally { setGuardando(false); }
  }

  async function subirQr(ev: React.FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const f = new FormData(ev.currentTarget);
    setGuardando(true); setMsg(null);
    try {
      await subirFormulario("/api/ventas/qr", f);
      setMsg({ tipo: "ok", texto: "QR de pago actualizado." });
      recargar();
    } catch (e) { setMsg({ tipo: "error", texto: mensajeDe(e) }); } finally { setGuardando(false); }
  }

  async function crearPolitica(ev: React.FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const form = ev.currentTarget;
    const f = new FormData(form);
    setGuardando(true); setMsg(null);
    try {
      await llamar("POST", "/api/ventas/politicas", {
        titulo: String(f.get("titulo") ?? ""),
        texto: String(f.get("texto") ?? ""),
        estado: String(f.get("estado") ?? "publicada"),
      });
      form.reset();
      setMsg({ tipo: "ok", texto: "Política guardada." });
      recargar();
    } catch (e) { setMsg({ tipo: "error", texto: mensajeDe(e) }); } finally { setGuardando(false); }
  }

  async function alternarPolitica(p: { id: number; titulo: string; texto: string; estado: string; orden: number }) {
    setGuardando(true); setMsg(null);
    try {
      await llamar("POST", "/api/ventas/politicas", { ...p, estado: p.estado === "publicada" ? "borrador" : "publicada" });
      recargar();
    } catch (e) { setMsg({ tipo: "error", texto: mensajeDe(e) }); } finally { setGuardando(false); }
  }

  const cfg = datos?.config;
  const listo = datos?.listoParaVender;

  return (
    <div className="space-y-5">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-primary-strong">Configuración del agente</p>
        <h1 className="text-2xl font-bold tracking-tight">Mi negocio</h1>
      </div>

      {msg && <Aviso tipo={msg.tipo} onCerrar={() => setMsg(null)}>{msg.texto}</Aviso>}
      {cargando && !datos && <Esqueletos n={3} />}
      {error && <ErrorCarga mensaje={error} onReintentar={recargar} />}

      {listo && (
        <Tarjeta className={listo.listo ? "border-ok/40 bg-ok-soft/40" : "border-warn/40 bg-warn-soft/50"}>
          <div className="flex items-center gap-2 font-semibold">
            {listo.listo ? <CheckCircle2 className="size-5 text-ok-text" aria-hidden /> : <AlertTriangle className="size-5 text-warn-text" aria-hidden />}
            {listo.listo ? "Listo para vender por WhatsApp" : "Faltan pasos para activar el catálogo en WhatsApp"}
          </div>
          {!listo.listo && <ul className="mt-2 list-disc pl-6 text-sm">{listo.faltantes.map((x) => <li key={x}>{x}</li>)}</ul>}
          {listo.qrPorVencer && <p className="mt-2 text-xs font-semibold text-warn-text">Aviso: el QR vence en menos de 7 días. Sube uno nuevo para no pausar las ventas.</p>}
        </Tarjeta>
      )}

      {datos && (
        <>
          <Tarjeta>
            <h2 className="mb-3 text-lg font-semibold">Datos del negocio y horario de revisión</h2>
            <form onSubmit={guardarDatos} className="grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0">
              <Campo etiqueta="Nombre del negocio">{(id) => <input id={id} name="nombre" required defaultValue={cfg?.nombre ?? ""} className={claseInput} />}</Campo>
              <Campo etiqueta="Rubro">{(id) => <input id={id} name="rubro" defaultValue={cfg?.rubro ?? ""} className={claseInput} />}</Campo>
              <Campo etiqueta="Descripción" className="sm:col-span-2">{(id) => <textarea id={id} name="descripcion" rows={2} defaultValue={cfg?.descripcion ?? ""} className={`${claseInput} py-2`} />}</Campo>
              <Campo etiqueta="Ciudad">{(id) => <input id={id} name="ciudad" defaultValue={cfg?.ciudad ?? ""} className={claseInput} />}</Campo>
              <Campo etiqueta="Sitio web">{(id) => <input id={id} name="sitio_web" defaultValue={cfg?.sitioWeb ?? ""} className={claseInput} />}</Campo>
              <Campo etiqueta="Trato del agente">{(id) => <select id={id} name="trato" defaultValue={cfg?.trato ?? "usted"} className={claseInput}><option value="usted">Usted</option><option value="tu">Tú</option></select>}</Campo>
              <div className="sm:col-span-2">
                <p className="mb-2 text-xs font-semibold text-muted">Horario de revisión humana de pagos (opcional)</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {DIAS.map((d) => {
                    const t = cfg?.horario?.[d]?.[0];
                    return (
                      <div key={d} className="flex items-center gap-2 text-xs">
                        <span className="w-16 shrink-0 capitalize">{d}</span>
                        <input name={`h_${d}_d`} type="time" defaultValue={t?.desde ?? ""} className={`${claseInput} min-h-9 min-w-0 px-2`} />
                        <span>a</span>
                        <input name={`h_${d}_h`} type="time" defaultValue={t?.hasta ?? ""} className={`${claseInput} min-h-9 min-w-0 px-2`} />
                      </div>
                    );
                  })}
                </div>
              </div>
              <div className="sm:col-span-2"><Boton type="submit" cargando={guardando}>Guardar datos</Boton></div>
            </form>
          </Tarjeta>

          <Tarjeta>
            <h2 className="mb-3 text-lg font-semibold">Datos de pago (QR)</h2>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[200px_1fr]">
              <div className="flex items-center justify-center rounded-lg border border-borde bg-soft p-3">
                {cfg?.tieneQr
                  ? <img src="/api/ventas/qr" alt="QR de pago" className="max-h-44 object-contain" />
                  : <span className="text-xs text-muted">Sin QR subido</span>}
              </div>
              <form onSubmit={subirQr} className="grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0">
                <Campo etiqueta="Titular de la cuenta">{(id) => <input id={id} name="titular" required defaultValue={cfg?.qrTitular ?? ""} className={claseInput} />}</Campo>
                <Campo etiqueta="Banco">{(id) => <input id={id} name="banco" defaultValue={cfg?.qrBanco ?? ""} className={claseInput} />}</Campo>
                <Campo etiqueta="Número de cuenta">{(id) => <input id={id} name="cuenta" defaultValue={cfg?.qrCuenta ?? ""} className={claseInput} />}</Campo>
                <Campo etiqueta="Vigente hasta">{(id) => <input id={id} name="vigente_hasta" type="date" required defaultValue={cfg?.qrVigenteHasta ?? ""} className={claseInput} />}</Campo>
                <Campo etiqueta="Imagen del QR (JPG/PNG, máx. 5 MB)" className="sm:col-span-2">{(id) => <input id={id} name="archivo" type="file" accept="image/jpeg,image/png" required className="w-full min-w-0 text-sm" />}</Campo>
                <div className="sm:col-span-2"><Boton type="submit" cargando={guardando}><Upload className="size-4" aria-hidden />Guardar QR</Boton></div>
              </form>
            </div>
          </Tarjeta>

          <Tarjeta className="space-y-4">
            <h2 className="text-lg font-semibold">Políticas y preguntas frecuentes</h2>
            <div className="space-y-2">
              {datos.politicas.map((p) => (
                <div key={p.id} className="rounded-lg bg-soft p-3 text-sm">
                  <p className="font-semibold">{p.titulo} <span className="ml-2 rounded bg-card px-2 py-0.5 text-xs">{p.estado}</span></p>
                  <p className="mt-1 whitespace-pre-wrap text-xs text-muted">{p.texto}</p>
                  <button type="button" disabled={guardando} onClick={() => void alternarPolitica(p)} className="mt-2 min-h-9 text-xs font-semibold text-primary-strong underline">{p.estado === "publicada" ? "Dejar de usar" : "Publicar"}</button>
                </div>
              ))}
            </div>
            <form onSubmit={crearPolitica} className="grid grid-cols-1 gap-3 border-t border-borde pt-3 [&>*]:min-w-0">
              <Campo etiqueta="Título">{(id) => <input id={id} name="titulo" required placeholder="Ej.: Política de reembolsos" className={claseInput} />}</Campo>
              <Campo etiqueta="Texto">{(id) => <textarea id={id} name="texto" required rows={3} className={`${claseInput} py-2`} />}</Campo>
              <Campo etiqueta="Estado">{(id) => <select id={id} name="estado" className={claseInput}><option value="publicada">Publicada</option><option value="borrador">Borrador</option></select>}</Campo>
              <div><Boton type="submit" cargando={guardando}><Plus className="size-4" aria-hidden />Agregar política</Boton></div>
            </form>
          </Tarjeta>
        </>
      )}
    </div>
  );
}

/** Editor embebido de Ficha de venta para un producto (usado desde Productos). */
export function FichaVentaEditor({ producto, ficha, onGuardado }: { producto: Producto; ficha?: FichaVentaPanel; onGuardado: () => void }) {
  const [guardando, setGuardando] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function guardar(ev: React.FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const f = new FormData(ev.currentTarget);
    setGuardando(true); setMsg(null);
    try {
      await llamar("POST", `/api/ventas/fichas/${producto.id}`, {
        precio_centavos: Math.round(Number(f.get("precio_bs")) * 100),
        descripcion: String(f.get("descripcion") ?? ""),
        demo_url: String(f.get("demo_url") ?? "").trim() || null,
        publicado: f.get("publicado") === "on",
        max_por_pedido: Number(f.get("max_por_pedido") ?? 20),
      });
      setMsg("Ficha guardada.");
      onGuardado();
    } catch (e) { setMsg(mensajeDe(e)); } finally { setGuardando(false); }
  }

  async function subirMedio(ev: React.FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const form = ev.currentTarget;
    const f = new FormData(form);
    f.append("producto_id", producto.id);
    setGuardando(true); setMsg(null);
    try {
      await subirFormulario("/api/ventas/medios", f);
      form.reset();
      setMsg("Medio subido.");
      onGuardado();
    } catch (e) { setMsg(mensajeDe(e)); } finally { setGuardando(false); }
  }

  async function borrarMedio(id: string) {
    setGuardando(true);
    try { await llamar("DELETE", `/api/ventas/medios/${id}`); onGuardado(); } finally { setGuardando(false); }
  }

  return (
    <div className="mt-3 space-y-3 rounded-lg border border-borde bg-soft/60 p-4">
      <p className="text-sm font-semibold">Ficha de venta en WhatsApp · {producto.nombre}</p>
      {msg && <p className="text-xs text-primary-strong">{msg}</p>}
      <form onSubmit={guardar} className="grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:min-w-0">
        <Campo etiqueta="Precio (Bs)">{(id) => <input id={id} name="precio_bs" type="number" step="0.01" min="0.5" required defaultValue={ficha ? ficha.precioCentavos / 100 : 20} className={claseInput} />}</Campo>
        <Campo etiqueta="Máximo por pedido">{(id) => <input id={id} name="max_por_pedido" type="number" min="1" max="50" defaultValue={ficha?.maxPorPedido ?? 20} className={claseInput} />}</Campo>
        <Campo etiqueta="URL de demo (opcional)" className="sm:col-span-2">{(id) => <input id={id} name="demo_url" type="url" defaultValue={ficha?.demoUrl ?? ""} placeholder="https://..." className={claseInput} />}</Campo>
        <Campo etiqueta="Descripción comercial" className="sm:col-span-2">{(id) => <textarea id={id} name="descripcion" rows={2} defaultValue={ficha?.descripcion ?? ""} className={`${claseInput} py-2`} />}</Campo>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" name="publicado" defaultChecked={ficha?.publicado ?? false} /> Publicado en WhatsApp
        </label>
        <div className="sm:col-span-2"><Boton chico type="submit" cargando={guardando}>Guardar ficha</Boton></div>
      </form>
      <div className="border-t border-borde pt-3">
        <p className="mb-2 text-xs font-semibold">Fotos (JPG/PNG ≤ 5 MB) y videos (MP4 ≤ 16 MB)</p>
        <div className="mb-2 flex flex-wrap gap-2">
          {(ficha?.medios ?? []).map((m) => (
            <div key={m.id} className="flex items-center gap-2 rounded bg-card px-2.5 py-1.5 text-xs border border-borde">
              <span>{m.tipo} ({Math.round(m.bytes / 1024)} KB)</span>
              <button type="button" onClick={() => borrarMedio(m.id)} className="text-bad-text"><Trash2 className="size-3.5" aria-hidden /></button>
            </div>
          ))}
        </div>
        <form onSubmit={subirMedio} className="flex flex-wrap items-center gap-2">
          <input name="archivo" type="file" accept="image/jpeg,image/png,video/mp4" required className="w-full min-w-0 text-xs sm:w-auto" />
          <input name="texto" placeholder="Texto opcional" className={`${claseInput} min-h-9 w-48`} />
          <Boton chico variante="secundario" type="submit" cargando={guardando}><Upload className="size-3.5" aria-hidden />Subir</Boton>
        </form>
      </div>
    </div>
  );
}
