"use client";
import { AlertTriangle, Check, Download, Eye, EyeOff, KeyRound, Plus, RefreshCw, Search, ShieldCheck, ShieldAlert, UserPlus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { llamar, mensajeDe } from "./api";
import { DialogoConfirmar } from "./dialogos";
import { FichaVentaEditor } from "./negocio-panel";
import type { Asignacion, Auditoria, FichaVentaPanel, FilaAuditoria, Ir, Producto, Vendedor } from "./tipos";
import { Avatar, Aviso, BarraCupo, BloqueSecreto, Boton, Campo, ErrorCarga, Esqueletos, Estado, Paginacion, Pildoras, Tarjeta, Vacio, claseInput } from "./ui";
import { fechaHora, hace, porcentaje, useLista } from "./utilidades";

const Titulo = ({ etiqueta, titulo, texto, derecha }: { etiqueta: string; titulo: string; texto?: string; derecha?: React.ReactNode }) => (
  <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
    <div className="min-w-0"><p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-primary-strong">{etiqueta}</p><h1 className="text-2xl font-bold tracking-tight md:text-[28px] md:leading-9">{titulo}</h1>{texto && <p className="mt-1 max-w-2xl text-sm text-muted">{texto}</p>}</div>{derecha}
  </div>
);

// ───────── Productos y llaves ─────────
export function Productos() {
  const { datos, error, cargando, recargar } = useLista<Producto>("/api/productos", ["productos"]);
  const fichas = useLista<FichaVentaPanel>("/api/ventas/fichas", ["productos"]);
  const [fichaAbierta, setFichaAbierta] = useState<string | null>(null);
  const [llave, setLlave] = useState<{ producto: string; apiKey: string } | null>(null);
  const [vigencia, setVigencia] = useState("vitalicia");
  const [pinEn, setPinEn] = useState<"portal" | "producto">("portal");
  const [enviando, setEnviando] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [nueva, setNueva] = useState<Producto | null>(null);
  const [q, setQ] = useState("");

  async function crear(ev: React.FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const form = ev.currentTarget, f = new FormData(form);
    setEnviando(true); setErr(null);
    try {
      const creado = await llamar<{ nombre: string; apiKey: string }>("POST", "/api/productos", {
        slug: String(f.get("slug")), nombre: String(f.get("nombre")), tipo: String(f.get("tipo")), origen: String(f.get("origen")),
        vigencia: vigencia === "dias" ? { tipo: "dias", dias: Number(f.get("dias")) } : { tipo: "vitalicia" }, ttl_token_segundos: Number(f.get("ttl")),
        pin_en: pinEn, ...(pinEn === "producto" ? { url_enlace: String(f.get("url_enlace")) } : {}),
      });
      setLlave({ producto: creado.nombre, apiKey: creado.apiKey });
      form.reset(); setVigencia("vitalicia"); setPinEn("portal"); recargar();
    } catch (e) { setErr(mensajeDe(e)); } finally { setEnviando(false); }
  }
  const lista = (datos ?? []).filter((p) => !q.trim() || `${p.nombre} ${p.slug}`.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <div>
      <Titulo etiqueta="Infraestructura & credenciales" titulo="Catálogo de productos y llaves de integración" texto="Cada producto tiene una llave única: es lo que prueba que solo ese producto puede validar con tu plataforma." />
      {llave && (
        <section role="alert" className="mb-5 rounded-xl border border-l-4 border-borde border-l-warn bg-warn-soft p-5 text-warn-text">
          <p className="mb-0.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider"><AlertTriangle className="size-4" aria-hidden />Exposición única</p>
          <h2 className="mb-2 text-lg font-semibold text-texto">Llave del producto: {llave.producto}</h2>
          <p className="mb-3 text-sm"><b>SE MUESTRA UNA SOLA VEZ.</b> Cópiala y guárdala en las variables de entorno del <b>servidor</b> del producto (<code className="rounded bg-card px-1 font-mono text-xs">PLATAFORMA_API_KEY</code>). Nunca en el navegador ni en un repositorio público. La plataforma solo guarda su hash.</p>
          <BloqueSecreto etiqueta="Llave" valor={llave.apiKey} />
          <div className="mt-3"><Boton variante="secundario" onClick={() => setLlave(null)}><Check className="size-4" aria-hidden />Ya la guardé</Boton></div>
        </section>
      )}
      <div className="mb-5 grid gap-5 lg:grid-cols-[1fr_320px]">
        <Tarjeta>
          <h2 className="mb-4 flex items-center gap-2 text-lg font-semibold tracking-tight"><span className="flex size-8 items-center justify-center rounded-lg bg-primary-soft text-primary-strong"><Plus className="size-4" aria-hidden /></span>Registrar nuevo producto</h2>
          <form onSubmit={crear} className="grid gap-4 sm:grid-cols-2">
            <Campo etiqueta="Nombre del producto" ayuda="Nombre público visible por el cliente.">{(id) => <input id={id} name="nombre" required className={claseInput} minLength={2} maxLength={120} />}</Campo>
            <Campo etiqueta="Identificador (slug)" ayuda="Identifica el producto; no se puede cambiar luego.">{(id) => <input id={id} name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" title="minúsculas, números y guiones" placeholder="microcurso-avanzado" className={`${claseInput} font-mono`} />}</Campo>
            <Campo etiqueta="Tipo de producto">{(id) => <select id={id} name="tipo" className={claseInput}><option value="curso">Curso digital</option><option value="html">Sitio HTML protegido</option><option value="externo">Producto externo</option></select>}</Campo>
            <Campo etiqueta="URL del producto" ayuda="Donde el portal entrega el acceso (recibe un POST con access_token).">{(id) => <input id={id} name="origen" type="url" required placeholder="https://mi-curso.com/acceso/callback" className={claseInput} />}</Campo>
            <div className="grid gap-4 rounded-lg bg-soft p-3 sm:col-span-2 sm:grid-cols-3">
              <Campo etiqueta="Vigencia del acceso">{(id) => <select id={id} className={claseInput} value={vigencia} onChange={(e) => setVigencia(e.target.value)}><option value="vitalicia">Vitalicia</option><option value="dias">Por días</option></select>}</Campo>
              {vigencia === "dias" ? <Campo etiqueta="Días de validez">{(id) => <input id={id} name="dias" type="number" min={1} max={36500} defaultValue={30} className={claseInput} />}</Campo> : <div className="hidden sm:block" />}
              <Campo etiqueta="Vida del token (s)" ayuda="Entre 60 y 86400. Menor = se nota antes una suspensión.">{(id) => <input id={id} name="ttl" type="number" min={60} max={86400} defaultValue={900} className={`${claseInput} font-mono`} />}</Campo>
            </div>
            <Campo etiqueta="¿Dónde se pide el PIN?" ayuda={pinEn === "portal" ? "El cliente escribe el PIN en la pantalla de la plataforma y luego entra al producto." : "El cliente escribe el PIN en la pantalla del propio producto; la plataforma sigue verificándolo y bloqueando los intentos."} className="sm:col-span-2">
              {(id) => <select id={id} className={claseInput} value={pinEn} onChange={(e) => setPinEn(e.target.value as "portal" | "producto")}><option value="portal">En el portal de la plataforma (recomendado)</option><option value="producto">Dentro del producto</option></select>}
            </Campo>
            {pinEn === "producto" && <Campo etiqueta="URL base del enlace" ayuda="Los enlaces serán esta URL + el código. Ej.: https://micurso.com/acceso" className="sm:col-span-2">{(id) => <input id={id} name="url_enlace" type="url" required placeholder="https://micurso.com/acceso" className={claseInput} />}</Campo>}
            <div className="flex flex-wrap items-center gap-3 sm:col-span-2"><Boton type="submit" cargando={enviando}><Plus className="size-4" aria-hidden />Registrar producto</Boton></div>
          </form>
          {err && <div className="mt-3"><Aviso tipo="error" onCerrar={() => setErr(null)}>{err}</Aviso></div>}
        </Tarjeta>
        <Tarjeta className="flex h-fit flex-col gap-3 bg-soft/60"><h2 className="flex items-center gap-2 text-base font-semibold"><KeyRound className="size-4 text-primary-strong" aria-hidden />Cómo funciona la llave</h2>
          <p className="text-[13px] text-muted">Al registrar el producto se genera su llave. Va en el <b>servidor</b> del producto y le permite renovar y validar los tokens que emite esta plataforma, solo los de su propio producto.</p>
          <p className="text-[13px] text-muted">Si se pierde o se filtra, usa <b>Nueva llave</b>: la anterior queda revocada en cuanto el validador recibe el evento.</p></Tarjeta>
      </div>

      <Tarjeta className="!p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 p-5 pb-3"><div><h2 className="text-lg font-semibold tracking-tight">Productos registrados</h2><p className="text-xs text-muted">{datos?.length ?? 0} configurados</p></div>
          <div className="relative w-full sm:w-64"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden /><input aria-label="Filtrar por slug o nombre" className={`${claseInput} pl-9`} placeholder="Filtrar por slug o nombre…" value={q} onChange={(e) => setQ(e.target.value)} /></div></div>
        {cargando && !datos && <div className="p-5"><Esqueletos n={2} /></div>}
        {error && <div className="p-5"><ErrorCarga mensaje={error} onReintentar={recargar} /></div>}
        {datos && datos.length === 0 && <div className="p-5"><Vacio titulo="Aún no hay productos." texto="Registra el primero con el formulario de arriba." /></div>}
        {lista.length > 0 && <div className="overflow-x-auto"><table className="w-full text-left text-sm">
          <thead><tr className="border-y border-borde text-[11px] uppercase tracking-wider text-muted"><th className="px-5 py-3 font-semibold">Producto</th><th className="px-3 py-3 font-semibold">Tipo</th><th className="px-3 py-3 font-semibold">Vigencia</th><th className="px-3 py-3 font-semibold">Token</th><th className="px-3 py-3 font-semibold">Estado</th><th className="px-5 py-3 text-right font-semibold">Acciones</th></tr></thead>
          <tbody className="divide-y divide-borde">{lista.map((p) => (
            <tr key={p.id}><td className="px-5 py-3"><p className="font-semibold">{p.nombre}</p><p className="font-mono text-xs text-muted">{p.slug}</p></td><td className="px-3 py-3"><span className="rounded bg-soft px-2 py-0.5 text-xs font-medium capitalize">{p.tipo}</span><p className="mt-1 text-[11px] text-muted">PIN: {p.pinEn === "producto" ? "en el producto" : "en el portal"}</p></td>
              <td className="px-3 py-3 text-muted">{p.vigenciaTipo === "dias" ? `${p.vigenciaDias} días` : "Vitalicia"}</td><td className="px-3 py-3 font-mono tnum">{p.ttl}s</td><td className="px-3 py-3"><Estado estado={p.estado} /></td>
              <td className="px-5 py-3 text-right">
                <div className="flex justify-end gap-2">
                  <Boton chico variante="fantasma" onClick={() => setFichaAbierta(fichaAbierta === p.id ? null : p.id)}>Ficha de venta</Boton>
                  <Boton chico variante="secundario" onClick={() => setNueva(p)}><RefreshCw className="size-3.5" aria-hidden />Nueva llave</Boton>
                </div>
              </td></tr>
          ))}</tbody></table></div>}
      </Tarjeta>
      {fichaAbierta && datos?.find((p) => p.id === fichaAbierta) && (
        <FichaVentaEditor
          producto={datos.find((p) => p.id === fichaAbierta)!}
          ficha={fichas.datos?.find((f) => f.productoId === fichaAbierta)}
          onGuardado={() => { fichas.recargar(); recargar(); }}
        />
      )}
      {nueva && <DialogoConfirmar titulo="Generar una llave nueva" subtitulo={nueva.nombre} icono={<KeyRound className="size-5" />} tono="aviso" textoBoton="Generar llave nueva" onCerrar={() => setNueva(null)}
        texto="La llave anterior dejará de funcionar en cuanto el validador reciba el evento. Tendrás que poner la nueva en el servidor del producto."
        onConfirmar={async () => { const r = await llamar<{ apiKey: string }>("POST", `/api/productos/${nueva.id}`, { accion: "regenerar_api_key" }); setLlave({ producto: nueva.nombre, apiKey: r.apiKey }); }} />}
    </div>
  );
}

// ───────── Vendedores ─────────
function fuerza(c: string): { puntos: number; texto: string } {
  const p = (c.length >= 10 ? 1 : 0) + (/[a-z]/.test(c) && /[A-Z]/.test(c) ? 1 : 0) + (/\d|[^\w\s]/.test(c) ? 1 : 0);
  return { puntos: p, texto: ["Muy débil", "Débil", "Aceptable", "Fuerte"][p]! };
}

export function Vendedores({ ir }: { ir: Ir }) {
  const ven = useLista<Vendedor>("/api/vendedores", ["vendedores"]);
  const asig = useLista<Asignacion>("/api/asignaciones", ["asignaciones"]);
  const [clave, setClave] = useState("");
  const [ver, setVer] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [f, setF] = useState<"todos" | "ACTIVO" | "SUSPENDIDO">("todos");

  const lista = ven.datos ?? [];
  const vivas = (asig.datos ?? []).filter((a) => a.estado !== "RETIRADA");
  const cupo = vivas.reduce((s, a) => ({ u: s.u + a.cupoUsado, t: s.t + a.cupoTotal }), { u: 0, t: 0 });
  const fz = fuerza(clave);
  const vista = lista.filter((v) => (f === "todos" || v.estado === f) && (!q.trim() || `${v.nombre} ${v.usuario}`.toLowerCase().includes(q.trim().toLowerCase())));

  async function crear(ev: React.FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const form = ev.currentTarget, d = new FormData(form);
    setEnviando(true); setErr(null); setOk(null);
    try {
      await llamar("POST", "/api/vendedores", { usuario: String(d.get("usuario")), nombre: String(d.get("nombre")), clave });
      form.reset(); setClave(""); setOk("Vendedor creado."); ven.recargar();
    } catch (e) { setErr(mensajeDe(e)); } finally { setEnviando(false); }
  }

  return (
    <div>
      <Titulo etiqueta="Operadores & permisos" titulo="Directorio de vendedores" texto="Da de alta a los operadores comerciales y revisa a qué productos tienen acceso." />
      <div className="mb-5 grid gap-4 sm:grid-cols-3">
        <Tarjeta><p className="text-[13px] text-muted">Total de vendedores</p><p className="mt-1 text-3xl font-bold tnum">{lista.length}</p><p className="mt-1 text-xs text-muted"><span className="text-ok-text">{lista.filter((v) => v.estado === "ACTIVO").length} activos</span> · <span className="text-warn-text">{lista.filter((v) => v.estado !== "ACTIVO").length} suspendidos</span></p></Tarjeta>
        <Tarjeta><p className="text-[13px] text-muted">Asignaciones vigentes</p><p className="mt-1 text-3xl font-bold tnum">{vivas.length}</p><p className="mt-1 text-xs text-muted">Producto × vendedor sin retirar</p></Tarjeta>
        <Tarjeta><p className="text-[13px] text-muted">Cupo total de la red</p><p className="mt-1 font-mono text-3xl font-bold tnum">{cupo.u}<span className="text-lg font-medium text-muted"> / {cupo.t}</span></p><div className="mt-2"><BarraCupo usado={cupo.u} total={cupo.t} mostrarTexto={false} /></div></Tarjeta>
      </div>
      <Tarjeta className="mb-5">
        <h2 className="mb-1 flex items-center gap-2 text-lg font-semibold tracking-tight"><span className="flex size-8 items-center justify-center rounded-lg bg-primary-soft text-primary-strong"><UserPlus className="size-4" aria-hidden /></span>Registrar nuevo vendedor</h2>
        <p className="mb-4 text-sm text-muted">Crea una cuenta para que un operador pueda entrar y emitir los accesos que le asignes.</p>
        {err && <div className="mb-3"><Aviso tipo="error" titulo={err} onCerrar={() => setErr(null)} /></div>}
        <form onSubmit={crear} className="grid gap-4 md:grid-cols-3">
          <Campo etiqueta="Nombre completo" ayuda="Visible en auditorías.">{(id) => <input id={id} name="nombre" required minLength={2} maxLength={120} className={claseInput} autoComplete="off" />}</Campo>
          <Campo etiqueta="Usuario (login)" derecha="Mín. 3 caracteres" ayuda="Único; con él inicia sesión.">{(id) => <input id={id} name="usuario" required minLength={3} maxLength={60} className={`${claseInput} font-mono`} autoComplete="off" />}</Campo>
          <Campo etiqueta="Contraseña inicial" derecha={clave ? `Fortaleza: ${fz.texto}` : "Mín. 10 caracteres"}>
            {(id) => (<><div className="relative"><input id={id} type={ver ? "text" : "password"} required minLength={10} maxLength={200} autoComplete="new-password" className={`${claseInput} pr-11`} value={clave} onChange={(e) => setClave(e.target.value)} />
              <button type="button" aria-label={ver ? "Ocultar contraseña" : "Mostrar contraseña"} onClick={() => setVer((v) => !v)} className="absolute right-1 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-lg text-muted hover:bg-borde/60">{ver ? <EyeOff className="size-4" /> : <Eye className="size-4" />}</button></div>
              <div className="flex gap-1" aria-hidden>{[0, 1, 2].map((i) => <span key={i} className={`h-1 flex-1 rounded-full ${i < fz.puntos ? (fz.puntos === 3 ? "bg-ok" : "bg-warn") : "bg-borde"}`} />)}</div></>)}
          </Campo>
          <div className="flex flex-wrap items-center gap-3 md:col-span-3"><Boton type="submit" cargando={enviando}><UserPlus className="size-4" aria-hidden />Crear vendedor</Boton>{ok && <span role="status" className="text-sm text-ok-text">{ok}</span>}</div>
        </form>
      </Tarjeta>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-72"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden /><input aria-label="Filtrar vendedores" className={`${claseInput} pl-9`} placeholder="Filtrar por nombre o usuario…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Pildoras valor={f} onCambiar={setF} opciones={[{ valor: "todos", etiqueta: "Todos", n: lista.length }, { valor: "ACTIVO", etiqueta: "Activos", n: lista.filter((v) => v.estado === "ACTIVO").length }, { valor: "SUSPENDIDO", etiqueta: "Suspendidos", n: lista.filter((v) => v.estado === "SUSPENDIDO").length }]} />
      </div>
      {ven.cargando && !ven.datos && <Esqueletos />}
      {ven.error && <ErrorCarga mensaje={ven.error} onReintentar={ven.recargar} />}
      {ven.datos && lista.length === 0 && <Vacio titulo="Aún no hay vendedores." texto="Crea el primero con el formulario de arriba." />}
      <div className="grid gap-3">
        {vista.map((v) => {
          const suyas = vivas.filter((a) => a.vendedorId === v.id);
          return (
            <Tarjeta key={v.id} className="flex flex-col gap-3 md:flex-row md:items-center">
              <div className="flex min-w-0 flex-1 items-center gap-3"><Avatar nombre={v.nombre} /><div className="min-w-0"><p className="truncate font-semibold">{v.nombre}</p><p className="truncate font-mono text-xs text-muted">{v.usuario}</p></div></div>
              <div className="flex flex-1 flex-wrap gap-1.5">{suyas.length === 0 ? <span className="text-xs text-muted">Sin productos asignados</span> : suyas.map((a) => (
                <span key={a.id} className={`rounded-md px-2 py-1 text-xs ${porcentaje(a.cupoUsado, a.cupoTotal) >= 100 ? "bg-bad-soft text-bad-text" : "bg-soft"}`}>{a.productoNombre} <span className="font-mono font-semibold tnum">({a.cupoUsado}/{a.cupoTotal})</span></span>))}</div>
              <div className="flex items-center justify-between gap-3 md:justify-end"><Estado estado={v.estado} /><Boton chico variante="secundario" onClick={() => ir("asignaciones", { vendedorId: v.id })}>Ver asignaciones</Boton></div>
            </Tarjeta>
          );
        })}
      </div>
    </div>
  );
}

// ───────── Auditoría ─────────
const FRASES: Record<string, string> = {
  "concesion.emitida": "emitió un acceso", "concesion.suspendida": "suspendió un acceso", "concesion.reactivada": "reactivó un acceso", "concesion.revocada": "revocó un acceso",
  "concesion.activada": "confirmó la activación de un acceso", "concesion.pin_regenerado": "generó un PIN nuevo para un acceso", "concesion.importada": "importó un acceso desde microcurso",
  "asignacion.otorgada": "asignó un producto a un vendedor", "asignacion.cupo_ajustado": "cambió el cupo de una asignación", "asignacion.cupo_repuesto": "repuso cupo de una asignación",
  "asignacion.suspendida": "suspendió una asignación", "asignacion.reactivada": "reactivó una asignación", "asignacion.retirada": "retiró una asignación",
  "producto.creado": "registró un producto", "producto.api_key_emitida": "emitió la llave de un producto", "producto.api_key_regenerada": "regeneró la llave de un producto",
  "vendedor.creado": "creó un vendedor", "administrador.creado": "creó un administrador",
};
const colorAccion = (a: string) => (a.includes("revoc") || a.includes("retirada") ? "bg-bad-soft text-bad-text" : a.includes("suspend") ? "bg-warn-soft text-warn-text" : a.startsWith("concesion.") ? "bg-ok-soft text-ok-text" : "bg-primary-soft text-primary-strong");
const POR_PAGINA = 10;

export function VistaAuditoria() {
  const ven = useLista<Vendedor>("/api/vendedores");
  const [datos, setDatos] = useState<Auditoria | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [accion, setAccion] = useState("");
  const [rol, setRol] = useState("");
  const [q, setQ] = useState("");
  const [pag, setPag] = useState(1);
  const [ahora] = useState(() => Date.now());

  const cargar = () => { setCargando(true); llamar<Auditoria>("GET", "/api/auditoria").then((d) => { setDatos(d); setErr(null); }).catch((e) => setErr(mensajeDe(e))).finally(() => setCargando(false)); };
  useEffect(cargar, []);

  const nombreActor = (f: FilaAuditoria) => (f.actorRol === "administrador" ? "Administrador" : f.actorRol === "sistema" ? (f.actorId === "validador" ? "Validador" : "Sistema") : ven.datos?.find((v) => v.id === f.actorId)?.nombre ?? "Vendedor");
  const filas = datos?.filas ?? [];
  const acciones = [...new Set(filas.map((f) => f.accion))].sort();
  const vista = useMemo(() => filas.filter((f) => (!accion || f.accion === accion) && (!rol || f.actorRol === rol) && (!q.trim() || `${f.actorId} ${f.objetoId} ${f.id}`.toLowerCase().includes(q.trim().toLowerCase()))), [filas, accion, rol, q]);
  const pagina = vista.slice((pag - 1) * POR_PAGINA, pag * POR_PAGINA);

  const exportar = () => {
    const blob = new Blob([JSON.stringify(vista, null, 2)], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "auditoria.json"; a.click(); URL.revokeObjectURL(a.href);
  };
  const integra = datos?.cadena.ok;

  return (
    <div>
      <Titulo etiqueta="Seguridad & cumplimiento" titulo="Auditoría y registro de acciones" texto="Cada acción administrativa o de emisión queda registrada y encadenada con el hash de la anterior: alterar o borrar un registro rompe la cadena." />
      {err && <ErrorCarga mensaje={err} onReintentar={cargar} />}
      {datos && (
        <Tarjeta className={`mb-4 flex flex-col gap-4 border-l-4 sm:flex-row sm:items-center ${integra ? "border-l-ok" : "border-l-bad bg-bad-soft"}`}>
          <span className={`flex size-14 shrink-0 items-center justify-center rounded-xl ${integra ? "bg-ok-soft text-ok-text" : "bg-bad text-white"}`}>{integra ? <ShieldCheck className="size-7" aria-hidden /> : <ShieldAlert className="size-7" aria-hidden />}</span>
          <div className="min-w-0 flex-1"><p className="text-xl font-semibold tracking-tight">{integra ? "Cadena de hashes: íntegra" : `CADENA ROTA en el registro #${datos.cadena.enId}`}</p>
            <p className={`text-sm ${integra ? "text-muted" : "font-medium text-bad-text"}`}>{integra ? `${datos.cadena.filas} registros verificados` : "Posible manipulación del registro: avisa de inmediato al responsable de seguridad."}</p></div>
          <div className="flex flex-wrap gap-2"><Boton variante="secundario" onClick={cargar} cargando={cargando}><RefreshCw className="size-4" aria-hidden />Verificar integridad ahora</Boton><Boton onClick={exportar}><Download className="size-4" aria-hidden />Exportar (.json)</Boton></div>
        </Tarjeta>
      )}
      <Tarjeta className="mb-4 grid gap-3 md:grid-cols-[220px_180px_1fr]">
        <select aria-label="Tipo de acción" className={claseInput} value={accion} onChange={(e) => { setAccion(e.target.value); setPag(1); }}><option value="">Todas las acciones ({filas.length})</option>{acciones.map((a) => <option key={a} value={a}>{a}</option>)}</select>
        <select aria-label="Rol" className={claseInput} value={rol} onChange={(e) => { setRol(e.target.value); setPag(1); }}><option value="">Todos los roles</option><option value="administrador">Administrador</option><option value="vendedor">Vendedor</option><option value="sistema">Sistema</option></select>
        <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden /><input aria-label="Buscar por id" className={`${claseInput} pl-9`} placeholder="Buscar por id corto, actor u objeto…" value={q} onChange={(e) => { setQ(e.target.value); setPag(1); }} /></div>
      </Tarjeta>
      {cargando && !datos && <Esqueletos />}
      {datos && vista.length === 0 && <Vacio titulo="Ningún registro coincide con los filtros." />}
      {pagina.length > 0 && (
        <Tarjeta className="!p-0">
          <ul className="divide-y divide-borde">{pagina.map((f) => (
            <li key={f.id} className="grid gap-2 px-4 py-3.5 md:grid-cols-[56px_150px_210px_1fr] md:items-center md:gap-4">
              <span className="font-mono text-xs font-semibold text-muted tnum">#{f.id}</span>
              <div className="text-sm"><p className="font-medium">{fechaHora(f.en)}</p><p className="text-xs text-muted">{hace(f.en, ahora)}</p></div>
              <div className="flex items-center gap-2.5"><Avatar nombre={nombreActor(f)} tam="sm" /><div className="min-w-0"><p className="truncate text-sm font-semibold">{nombreActor(f)}</p><p className="truncate font-mono text-[11px] text-muted">{f.actorRol} · {f.actorId.slice(0, 8)}</p></div></div>
              <div className="min-w-0"><p className="text-sm">{nombreActor(f)} {FRASES[f.accion] ?? f.accion.replace(".", " · ")}</p>
                <p className="mt-1 flex flex-wrap gap-1.5"><span className={`rounded px-1.5 py-0.5 font-mono text-[11px] ${colorAccion(f.accion)}`}>{f.accion}</span><span className="rounded bg-soft px-1.5 py-0.5 font-mono text-[11px] text-muted">{f.objetoTipo} {f.objetoId.slice(0, 8)}</span></p></div>
            </li>
          ))}</ul>
          <Paginacion pagina={pag} total={vista.length} porPagina={POR_PAGINA} onCambiar={setPag} etiqueta="registros" />
        </Tarjeta>
      )}
      <p className="mt-3 text-center text-xs text-muted">Se muestran los últimos 200 registros. La verificación de la cadena recorre todos.</p>
    </div>
  );
}
