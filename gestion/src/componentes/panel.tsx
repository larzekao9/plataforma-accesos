"use client";
import { useCallback, useEffect, useState } from "react";
import { llamar, mensajeDe } from "./api";

// Panel mínimo. El administrador ve todo; el vendedor solo lo que se le asignó. Los permisos REALES se aplican en el
// servidor: ocultar un botón aquí es comodidad, no seguridad.

type Rol = "administrador" | "vendedor";
interface Yo { id: string; rol: Rol; nombre: string }
interface Producto { id: string; slug: string; nombre: string; tipo: string; vigenciaTipo: string; vigenciaDias: number | null; ttl: number; estado: string }
interface Vendedor { id: string; usuario: string; nombre: string; estado: string }
interface Asignacion { id: string; productoId: string; productoSlug: string; productoNombre: string; vendedorId: string; vendedor: string; cupoTotal: number; cupoUsado: number; vence: string | null; estado: string }
interface Concesion { id: string; productoSlug: string; estado: string; vence: string | null; creadoEn: string; titular: string | null; puedeSuspender: boolean }
interface FilaAuditoria { id: number; actorId: string; actorRol: string; accion: string; objetoTipo: string; objetoId: string; en: string }
interface Auditoria { filas: FilaAuditoria[]; cadena: { ok: boolean; filas: number; enId?: number } }
interface Emision { concesion_id: string; enlace: string; pin: string; vence: string | null }

const fecha = (s: string | null) => (s ? new Date(s).toLocaleString("es") : "—");
const tono = (estado: string) => (["ACTIVA", "ACTIVO"].includes(estado) ? "ok" : ["ACTIVANDO", "SUSPENDIDA", "SUSPENDIDO", "PAUSADO"].includes(estado) ? "aviso" : "mal");
const Etiqueta = ({ estado }: { estado: string }) => <span className={`etiqueta ${tono(estado)}`}>{estado}</span>;

export function Panel() {
  const [yo, setYo] = useState<Yo | null>(null);
  const [pestana, setPestana] = useState("asignaciones");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    llamar<Yo>("GET", "/api/yo").then(setYo).catch(() => window.location.assign("/login"));
  }, []);

  if (!yo) return <main><p className="suave">Cargando…</p></main>;
  const admin = yo.rol === "administrador";
  const pestanas: [string, string][] = admin
    ? [["asignaciones", "Asignaciones"], ["accesos", "Accesos"], ["productos", "Productos"], ["vendedores", "Vendedores"], ["auditoria", "Auditoría"]]
    : [["asignaciones", "Mis productos"], ["accesos", "Mis accesos"]];

  async function salir() {
    await llamar("POST", "/api/logout").catch(() => null);
    window.location.assign("/login");
  }

  return (
    <main>
      <div className="barra">
        <div>
          <h1>Gestión de accesos</h1>
          <span className="suave">{yo.nombre} · {admin ? "administrador" : "vendedor"}</span>
        </div>
        <button className="boton suave" onClick={salir}>Salir</button>
      </div>
      <div className="pestanas" role="tablist">
        {pestanas.map(([k, t]) => (
          <button key={k} role="tab" aria-selected={pestana === k} onClick={() => { setPestana(k); setError(null); }}>{t}</button>
        ))}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {pestana === "asignaciones" && <Asignaciones admin={admin} onError={setError} />}
      {pestana === "accesos" && <Accesos admin={admin} onError={setError} />}
      {admin && pestana === "productos" && <Productos onError={setError} />}
      {admin && pestana === "vendedores" && <Vendedores onError={setError} />}
      {admin && pestana === "auditoria" && <VistaAuditoria onError={setError} />}
    </main>
  );
}

function useLista<T>(ruta: string | null, onError: (m: string | null) => void) {
  const [datos, setDatos] = useState<T[] | null>(null);
  const recargar = useCallback(() => {
    if (!ruta) return;
    llamar<T[]>("GET", ruta).then((d) => { setDatos(d); onError(null); }).catch((e) => onError(mensajeDe(e)));
  }, [ruta, onError]);
  useEffect(recargar, [recargar]);
  return [datos, recargar] as const;
}

type Props = { onError: (m: string | null) => void };

function Productos({ onError }: Props) {
  const [lista, recargar] = useLista<Producto>("/api/productos", onError);
  const [vigencia, setVigencia] = useState("vitalicia");
  const [llave, setLlave] = useState<{ producto: string; apiKey: string } | null>(null);
  async function regenerar(p: Producto) {
    if (!window.confirm(`Se generará una llave NUEVA para "${p.nombre}" y la anterior dejará de funcionar. ¿Continuar?`)) return;
    try { const r = await llamar<{ apiKey: string }>("POST", `/api/productos/${p.id}`, { accion: "regenerar_api_key" }); setLlave({ producto: p.nombre, apiKey: r.apiKey }); onError(null); } catch (err) { onError(mensajeDe(err)); }
  }
  async function crear(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const form = e.currentTarget;
    try {
      const creado = await llamar<{ nombre: string; apiKey: string }>("POST", "/api/productos", {
        slug: String(f.get("slug")), nombre: String(f.get("nombre")), tipo: String(f.get("tipo")), origen: String(f.get("origen")),
        vigencia: vigencia === "dias" ? { tipo: "dias", dias: Number(f.get("dias")) } : { tipo: "vitalicia" },
        ttl_token_segundos: Number(f.get("ttl")),
      });
      setLlave({ producto: creado.nombre, apiKey: creado.apiKey });
      form.reset(); setVigencia("vitalicia"); recargar();
    } catch (err) { onError(mensajeDe(err)); }
  }
  return (
    <>
      {llave && (
        <section className="tarjeta aviso-unico" role="alert">
          <h2>Llave del producto: {llave.producto}</h2>
          <p><b>Se muestra UNA sola vez.</b> Es lo que prueba que el producto es el registrado: ponla en el entorno del servidor del producto (<code>PLATAFORMA_API_KEY</code>), nunca en el navegador ni en el repositorio. La plataforma solo guarda su hash.</p>
          <div className="secreto">{llave.apiKey}</div>
          <button className="boton" onClick={() => setLlave(null)}>Ya la guardé</button>
        </section>
      )}
      <section className="tarjeta">
        <h2>Registrar producto</h2>
        <form className="fila-form" onSubmit={crear}>
          <label>Identificador (slug)<input name="slug" placeholder="microcurso" required /></label>
          <label>Nombre<input name="nombre" required /></label>
          <label>Tipo<select name="tipo"><option value="curso">curso</option><option value="html">html</option><option value="externo">externo</option></select></label>
          <label>URL del producto<input name="origen" type="url" placeholder="https://…" required /></label>
          <label>Vigencia<select value={vigencia} onChange={(e) => setVigencia(e.target.value)}><option value="vitalicia">vitalicia</option><option value="dias">por días</option></select></label>
          {vigencia === "dias" && <label>Días<input name="dias" type="number" min={1} defaultValue={30} /></label>}
          <label>Vida del token (s)<input name="ttl" type="number" min={60} max={86400} defaultValue={900} /></label>
          <button className="boton">Crear</button>
        </form>
      </section>
      <Tabla vacio="Aún no hay productos." cabeceras={["Producto", "Tipo", "Vigencia", "Token (s)", "Estado", ""]}
        filas={lista?.map((p) => [<b key="n">{p.nombre} <span className="suave">({p.slug})</span></b>, p.tipo, p.vigenciaTipo === "dias" ? `${p.vigenciaDias} días` : "vitalicia", p.ttl, <Etiqueta key="e" estado={p.estado} />,
          <button key="k" className="boton suave" onClick={() => regenerar(p)}>Nueva llave</button>])} />
    </>
  );
}

function Vendedores({ onError }: Props) {
  const [lista, recargar] = useLista<Vendedor>("/api/vendedores", onError);
  async function crear(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const form = e.currentTarget;
    try {
      await llamar("POST", "/api/vendedores", { usuario: String(f.get("usuario")), nombre: String(f.get("nombre")), clave: String(f.get("clave")) });
      form.reset(); recargar();
    } catch (err) { onError(mensajeDe(err)); }
  }
  return (
    <>
      <section className="tarjeta">
        <h2>Nuevo vendedor</h2>
        <form className="fila-form" onSubmit={crear}>
          <label>Usuario<input name="usuario" minLength={3} required autoComplete="off" /></label>
          <label>Nombre<input name="nombre" required /></label>
          <label>Contraseña inicial (mín. 10)<input name="clave" type="password" minLength={10} required autoComplete="new-password" /></label>
          <button className="boton">Crear</button>
        </form>
      </section>
      <Tabla vacio="Aún no hay vendedores." cabeceras={["Nombre", "Usuario", "Estado"]}
        filas={lista?.map((v) => [v.nombre, v.usuario, <Etiqueta key="e" estado={v.estado} />])} />
    </>
  );
}

function Asignaciones({ admin, onError }: { admin: boolean } & Props) {
  const [lista, recargar] = useLista<Asignacion>("/api/asignaciones", onError);
  const [productos] = useLista<Producto>("/api/productos", onError);
  const [vendedores] = useLista<Vendedor>(admin ? "/api/vendedores" : null, onError);
  const [emision, setEmision] = useState<(Emision & { producto: string }) | null>(null);

  async function crear(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const form = e.currentTarget;
    const vence = String(f.get("vence") ?? "");
    try {
      await llamar("POST", "/api/asignaciones", {
        producto_id: String(f.get("producto")), vendedor_id: String(f.get("vendedor")), cupo_total: Number(f.get("cupo")),
        vence: vence ? new Date(vence).toISOString() : null,
      });
      form.reset(); recargar();
    } catch (err) { onError(mensajeDe(err)); }
  }
  async function accion(id: string, cuerpo: object, confirmar?: string) {
    if (confirmar && !window.confirm(confirmar)) return;
    try { await llamar("POST", `/api/asignaciones/${id}`, cuerpo); recargar(); onError(null); } catch (err) { onError(mensajeDe(err)); }
  }
  async function emitir(a: Asignacion) {
    const titular = window.prompt("Nombre del cliente (opcional):") ?? undefined;
    try {
      const r = await llamar<Emision>("POST", "/api/concesiones", {
        asignacion_id: a.id, titular: titular ? { nombre: titular } : undefined, clave_idempotencia: crypto.randomUUID(),
      });
      setEmision({ ...r, producto: a.productoNombre }); recargar(); onError(null);
    } catch (err) { onError(mensajeDe(err)); }
  }

  return (
    <>
      {emision && <EmisionUnica e={emision} cerrar={() => setEmision(null)} />}
      {admin && (
        <section className="tarjeta">
          <h2>Asignar producto a un vendedor</h2>
          <form className="fila-form" onSubmit={crear}>
            <label>Producto<select name="producto" required>{productos?.filter((p) => p.estado === "ACTIVO").map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select></label>
            <label>Vendedor<select name="vendedor" required>{vendedores?.filter((v) => v.estado === "ACTIVO").map((v) => <option key={v.id} value={v.id}>{v.nombre}</option>)}</select></label>
            <label>Cupo<input name="cupo" type="number" min={0} defaultValue={10} required /></label>
            <label>Vence (opcional)<input name="vence" type="date" /></label>
            <button className="boton">Asignar</button>
          </form>
        </section>
      )}
      <Tabla vacio={admin ? "Aún no hay asignaciones." : "El administrador todavía no te asignó ningún producto."}
        cabeceras={admin ? ["Producto", "Vendedor", "Cupo", "Vence", "Estado", ""] : ["Producto", "Cupo usado", "Vence", "Estado", ""]}
        filas={lista?.map((a) => {
          const celdaCupo = `${a.cupoUsado} / ${a.cupoTotal}`;
          const botones = (
            <div className="acciones" key="a">
              {a.estado === "ACTIVA" && <button className="boton" onClick={() => emitir(a)} disabled={a.cupoUsado >= a.cupoTotal}>Emitir acceso</button>}
              {admin && a.estado !== "RETIRADA" && (<>
                <button className="boton suave" onClick={() => { const n = window.prompt("Nuevo cupo total:", String(a.cupoTotal)); if (n !== null) accion(a.id, { accion: "ajustar_cupo", cupo_total: Number(n) }); }}>Cupo</button>
                <button className="boton suave" onClick={() => { const n = window.prompt("¿Cuántos cupos reponer?", "1"); const m = n ? window.prompt("Motivo:") : null; if (n && m) accion(a.id, { accion: "reponer_cupo", cantidad: Number(n), motivo: m }); }}>Reponer</button>
                {a.estado === "ACTIVA" && <button className="boton suave" onClick={() => accion(a.id, { accion: "suspender" })}>Suspender</button>}
                {a.estado === "SUSPENDIDA" && <button className="boton suave" onClick={() => accion(a.id, { accion: "reactivar" })}>Reactivar</button>}
                <button className="boton peligro" onClick={() => accion(a.id, { accion: "retirar" }, "Retirar la asignación. Los accesos ya emitidos NO se tocan; solo se impide emitir nuevos. ¿Continuar?")}>Retirar</button>
              </>)}
            </div>
          );
          return admin
            ? [<b key="p">{a.productoNombre}</b>, a.vendedor, celdaCupo, fecha(a.vence), <Etiqueta key="e" estado={a.estado} />, botones]
            : [<b key="p">{a.productoNombre}</b>, celdaCupo, fecha(a.vence), <Etiqueta key="e" estado={a.estado} />, botones];
        })} />
    </>
  );
}

function EmisionUnica({ e, cerrar }: { e: Emision & { producto: string }; cerrar: () => void }) {
  const [copiado, setCopiado] = useState<string | null>(null);
  const copiar = (t: string, k: string) => navigator.clipboard.writeText(t).then(() => setCopiado(k)).catch(() => undefined);
  return (
    <section className="tarjeta aviso-unico" role="alert">
      <h2>Acceso emitido: {e.producto}</h2>
      <p><b>Se muestra UNA sola vez.</b> Cópialo ahora y envíaselo al cliente; la plataforma no guarda el enlace ni el PIN en claro.</p>
      <div>Enlace</div><div className="secreto">{e.enlace}</div>
      <button className="boton suave" onClick={() => copiar(e.enlace, "e")}>{copiado === "e" ? "Copiado" : "Copiar enlace"}</button>
      <div style={{ marginTop: 10 }}>PIN</div><div className="secreto">{e.pin}</div>
      <button className="boton suave" onClick={() => copiar(e.pin, "p")}>{copiado === "p" ? "Copiado" : "Copiar PIN"}</button>
      <p className="suave">Vence: {e.vence ? fecha(e.vence) : "nunca (vitalicio)"} · El acceso queda “ACTIVANDO” unos segundos mientras el validador lo confirma.</p>
      <button className="boton" onClick={cerrar}>Ya lo copié</button>
    </section>
  );
}

function Accesos({ admin, onError }: { admin: boolean } & Props) {
  const [lista, recargar] = useLista<Concesion>("/api/concesiones", onError);
  const [pin, setPin] = useState<{ id: string; pin: string } | null>(null);
  async function accion(id: string, cuerpo: { accion: string; motivo?: string }, confirmar?: string) {
    if (confirmar && !window.confirm(confirmar)) return;
    try {
      const r = await llamar<{ pin?: string }>("POST", `/api/concesiones/${id}`, cuerpo);
      if (r.pin) setPin({ id, pin: r.pin });
      recargar(); onError(null);
    } catch (err) { onError(mensajeDe(err)); }
  }
  const pedirMotivo = () => { const m = window.prompt("Motivo (mínimo 3 letras):"); return m && m.trim().length >= 3 ? m.trim() : null; };
  return (
    <>
      {pin && (
        <section className="tarjeta aviso-unico" role="alert">
          <h2>PIN nuevo</h2>
          <p><b>Se muestra una sola vez.</b> El PIN anterior dejó de servir.</p>
          <div className="secreto">{pin.pin}</div>
          <button className="boton" onClick={() => setPin(null)}>Ya lo copié</button>
        </section>
      )}
      <Tabla vacio="Aún no se emitió ningún acceso." cabeceras={["Producto", "Cliente", "Emitido", "Vence", "Estado", ""]}
        filas={lista?.map((c) => [
          <b key="p">{c.productoSlug}</b>, c.titular ?? <span key="t" className="suave">—</span>, fecha(c.creadoEn), c.vence ? fecha(c.vence) : "vitalicio", <Etiqueta key="e" estado={c.estado} />,
          <div className="acciones" key="a">
            {c.puedeSuspender && c.estado === "ACTIVA" && <button className="boton suave" onClick={() => { const m = pedirMotivo(); if (m) accion(c.id, { accion: "suspender", motivo: m }); }}>Suspender</button>}
            {c.puedeSuspender && !["REVOCADA", "VENCIDA"].includes(c.estado) && <button className="boton suave" onClick={() => accion(c.id, { accion: "regenerar_pin" }, "Se generará un PIN nuevo y el actual dejará de servir. ¿Continuar?")}>Nuevo PIN</button>}
            {admin && c.estado === "SUSPENDIDA" && <button className="boton suave" onClick={() => accion(c.id, { accion: "reactivar" })}>Reactivar</button>}
            {admin && c.estado !== "REVOCADA" && <button className="boton peligro" onClick={() => { const m = pedirMotivo(); if (m) accion(c.id, { accion: "revocar", motivo: m }, "Revocar es definitivo y NO devuelve el cupo. ¿Continuar?"); }}>Revocar</button>}
          </div>,
        ])} />
    </>
  );
}

function VistaAuditoria({ onError }: Props) {
  const [datos, setDatos] = useState<Auditoria | null>(null);
  useEffect(() => { llamar<Auditoria>("GET", "/api/auditoria").then(setDatos).catch((e) => onError(mensajeDe(e))); }, [onError]);
  if (!datos) return <p className="suave">Cargando…</p>;
  return (
    <>
      <p>
        Cadena de hashes: {datos.cadena.ok
          ? <span className="etiqueta ok">íntegra · {datos.cadena.filas} registros</span>
          : <span className="etiqueta mal">ROTA en el registro #{datos.cadena.enId}</span>}
      </p>
      <Tabla vacio="Sin registros." cabeceras={["#", "Cuándo", "Quién", "Acción", "Objeto"]}
        filas={datos.filas.map((f) => [f.id, fecha(f.en), <span key="q">{f.actorRol} <span className="suave">{f.actorId.slice(0, 8)}</span></span>, f.accion, <span key="o" className="suave">{f.objetoTipo} {f.objetoId.slice(0, 8)}</span>])} />
    </>
  );
}

function Tabla({ cabeceras, filas, vacio }: { cabeceras: string[]; filas: React.ReactNode[][] | undefined; vacio: string }) {
  if (!filas) return <p className="suave">Cargando…</p>;
  if (filas.length === 0) return <p className="suave">{vacio}</p>;
  return (
    <div className="tarjeta envoltura">
      <table className="tabla">
        <thead><tr>{cabeceras.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
        <tbody>{filas.map((f, i) => <tr key={i}>{f.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}
