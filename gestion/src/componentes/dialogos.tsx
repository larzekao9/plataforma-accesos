"use client";
import { Ban, KeyRound, MessageCircle, PauseCircle, RotateCcw, ShieldAlert, SlidersHorizontal, Trash2, Undo2, Send } from "lucide-react";
import { useState, type ReactNode } from "react";
import { llamar, mensajeDe } from "./api";
import type { Asignacion, Concesion, Emision, Producto } from "./tipos";
import { BloqueSecreto, Aviso, Boton, Campo, Dialogo, claseInput } from "./ui";
import { copiar, mensajeWhatsApp } from "./utilidades";

/** Ejecuta una llamada con estado de "enviando" y error, para los botones de los diálogos. */
function useEnvio() {
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function ejecutar<T>(f: () => Promise<T>): Promise<T | undefined> {
    setEnviando(true); setError(null);
    try { return await f(); } catch (e) { setError(mensajeDe(e)); return undefined; } finally { setEnviando(false); }
  }
  return { enviando, error, ejecutar, setError };
}

const MOTIVO_MINIMO = 3;
const motivoValido = (m: string) => m.trim().length >= MOTIVO_MINIMO;

// ───────── Confirmación genérica ─────────
export function DialogoConfirmar({ titulo, subtitulo, icono, tono = "normal", texto, textoBoton, onCerrar, onConfirmar, children }: {
  titulo: string; subtitulo?: string; icono?: ReactNode; tono?: "normal" | "peligro" | "aviso"; texto: ReactNode; textoBoton: string;
  onCerrar: () => void; onConfirmar: () => Promise<unknown>; children?: ReactNode;
}) {
  const { enviando, error, ejecutar } = useEnvio();
  const confirmar = async () => { let hecho = false; await ejecutar(async () => { await onConfirmar(); hecho = true; }); if (hecho) onCerrar(); };
  return (
    <Dialogo titulo={titulo} subtitulo={subtitulo} icono={icono} tono={tono} onCerrar={onCerrar}
      pie={<><Boton variante="secundario" onClick={onCerrar}>Cancelar</Boton><Boton variante={tono === "peligro" ? "peligro" : tono === "aviso" ? "aviso" : "primario"} cargando={enviando} onClick={confirmar}>{textoBoton}</Boton></>}>
      <p className="text-sm text-muted">{texto}</p>{children}
      {error && <Aviso tipo="error">{error}</Aviso>}
    </Dialogo>
  );
}

// ───────── Emitir acceso (+ resultado de un solo uso) ─────────
export function DialogoEmitir({ asignacion, onCerrar, onEmitido }: { asignacion: Asignacion; onCerrar: () => void; onEmitido: (e: Emision, cliente: string) => void }) {
  const [cliente, setCliente] = useState("");
  const { enviando, error, ejecutar } = useEnvio();
  async function emitir(ev: React.FormEvent) {
    ev.preventDefault();
    const nombre = cliente.trim();
    const e = await ejecutar(() => llamar<Emision>("POST", "/api/concesiones", {
      asignacion_id: asignacion.id, titular: nombre ? { nombre } : undefined, clave_idempotencia: crypto.randomUUID(),
    }));
    if (e) onEmitido(e, nombre);
  }
  return (
    <Dialogo titulo={`Emitir acceso: ${asignacion.productoNombre}`} subtitulo={`Te quedan ${asignacion.cupoTotal - asignacion.cupoUsado} cupos`} icono={<Send className="size-5" />} onCerrar={onCerrar}>
      <form onSubmit={emitir} className="flex flex-col gap-4">
        <Campo etiqueta="Nombre del cliente (opcional)" ayuda="Solo para que lo reconozcas en tu lista.">
          {(id) => <input id={id} className={claseInput} value={cliente} onChange={(e) => setCliente(e.target.value)} maxLength={120} autoComplete="off" placeholder="Ej. Ana Pérez" />}
        </Campo>
        {error && <Aviso tipo="error">{error}</Aviso>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Boton type="button" variante="secundario" onClick={onCerrar}>Cancelar</Boton>
          <Boton type="submit" cargando={enviando}>{enviando ? "Emitiendo…" : "Emitir acceso"}</Boton>
        </div>
      </form>
    </Dialogo>
  );
}

/** El administrador emite sin vendedor: elige el producto. */
export function DialogoEmitirDirecto({ productos, onCerrar, onEmitido }: { productos: Producto[]; onCerrar: () => void; onEmitido: (e: Emision, producto: string, cliente: string) => void }) {
  const activos = productos.filter((p) => p.estado === "ACTIVO");
  const [productoId, setProductoId] = useState("");
  const [cliente, setCliente] = useState("");
  const { enviando, error, ejecutar } = useEnvio();
  const elegido = activos.find((p) => p.id === productoId) ?? activos[0];
  async function emitir(ev: React.FormEvent) {
    ev.preventDefault();
    if (!elegido) return;
    const nombre = cliente.trim();
    const e = await ejecutar(() => llamar<Emision>("POST", "/api/concesiones", {
      producto_id: elegido.id, titular: nombre ? { nombre } : undefined, clave_idempotencia: crypto.randomUUID(),
    }));
    if (e) onEmitido(e, elegido.nombre, nombre);
  }
  return (
    <Dialogo titulo="Emitir acceso directo" subtitulo="Sin vendedor y sin cupo" icono={<Send className="size-5" />} onCerrar={onCerrar}>
      <form onSubmit={emitir} className="flex flex-col gap-4">
        <Campo etiqueta="Producto *">{(id) => <select id={id} className={claseInput} value={elegido?.id ?? ""} onChange={(e) => setProductoId(e.target.value)} required>{activos.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select>}</Campo>
        <Campo etiqueta="Nombre del cliente (opcional)" ayuda="Solo para que lo reconozcas en tu lista.">
          {(id) => <input id={id} className={claseInput} value={cliente} onChange={(e) => setCliente(e.target.value)} maxLength={120} autoComplete="off" placeholder="Ej. Ana Pérez" />}
        </Campo>
        {error && <Aviso tipo="error">{error}</Aviso>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Boton type="button" variante="secundario" onClick={onCerrar}>Cancelar</Boton>
          <Boton type="submit" cargando={enviando} disabled={!elegido}>{enviando ? "Emitiendo…" : "Emitir acceso"}</Boton>
        </div>
      </form>
    </Dialogo>
  );
}

/** El enlace y el PIN en claro: UNA sola vez. Nunca se guardan (ni en localStorage ni en la URL); al cerrar, desaparecen. */
export function DialogoAccesoEmitido({ emision, producto, cliente, onCerrar }: { emision: Emision; producto: string; cliente: string; onCerrar: () => void }) {
  const [ok, setOk] = useState(false);
  return (
    <Dialogo titulo="¡Acceso emitido con éxito!" subtitulo={`${producto}${cliente ? ` · ${cliente}` : ""}`} icono={<Send className="size-5" />} bloquear onCerrar={onCerrar}
      pie={<Boton variante="secundario" onClick={onCerrar}>Ya lo copié (cerrar y descartar secretos)</Boton>}>
      <Aviso tipo="warn" titulo="SE MUESTRA UNA SOLA VEZ">
        Cópialo ahora y envíaselo al cliente. La plataforma no guarda el enlace ni el PIN en claro: al cerrar esta ventana no hay forma de verlos de nuevo.
      </Aviso>
      <BloqueSecreto etiqueta="Enlace de validación" valor={emision.enlace} />
      <BloqueSecreto etiqueta="PIN de acceso (6 dígitos)" valor={emision.pin} grande />
      <Boton variante="whatsapp" ancho onClick={async () => { if (await copiar(mensajeWhatsApp({ cliente, producto, enlace: emision.enlace, pin: emision.pin }))) { setOk(true); setTimeout(() => setOk(false), 2500); } }}>
        <MessageCircle className="size-5" aria-hidden />{ok ? "Mensaje copiado" : "Copiar mensaje para WhatsApp"}
      </Boton>
      <p className="text-xs text-muted">Vence: {emision.vence ? new Date(emision.vence).toLocaleDateString("es") : "nunca (vitalicio)"} · El acceso queda “ACTIVANDO” unos segundos mientras el validador lo confirma.</p>
    </Dialogo>
  );
}

// ───────── Suspender / reactivar / revocar un acceso ─────────
export function DialogoSuspenderAcceso({ concesion, cliente, onCerrar, onHecho }: { concesion: Concesion; cliente: string; onCerrar: () => void; onHecho: () => void }) {
  const [motivo, setMotivo] = useState("");
  const [tocado, setTocado] = useState(false);
  const { enviando, error, ejecutar } = useEnvio();
  const valido = motivoValido(motivo);
  async function enviar(ev: React.FormEvent) {
    ev.preventDefault(); setTocado(true);
    if (!valido) return;
    const r = await ejecutar(() => llamar("POST", `/api/concesiones/${concesion.id}`, { accion: "suspender", motivo: motivo.trim() }));
    if (r) { onHecho(); onCerrar(); }
  }
  return (
    <Dialogo titulo={`Suspender acceso de ${cliente}`} subtitulo={concesion.productoSlug} icono={<PauseCircle className="size-5" />} tono="aviso" onCerrar={onCerrar}>
      <form onSubmit={enviar} className="flex flex-col gap-4">
        <p className="text-sm text-muted">El cliente no podrá volver a entrar. Se nota, como máximo, en la siguiente renovación de su sesión. Se puede reactivar después.</p>
        <Campo etiqueta="Motivo" error={tocado && !valido ? `Escribe al menos ${MOTIVO_MINIMO} letras.` : null} derecha="Queda en la auditoría">
          {(id) => <textarea id={id} className={`${claseInput} min-h-24 py-2`} value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={500} />}
        </Campo>
        {error && <Aviso tipo="error">{error}</Aviso>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Boton type="button" variante="secundario" onClick={onCerrar}>Cancelar</Boton><Boton type="submit" variante="aviso" cargando={enviando}>Suspender</Boton>
        </div>
      </form>
    </Dialogo>
  );
}

export const DialogoReactivarAcceso = ({ concesion, cliente, onCerrar, onHecho }: { concesion: Concesion; cliente: string; onCerrar: () => void; onHecho: () => void }) => (
  <DialogoConfirmar titulo={`Reactivar acceso de ${cliente}`} subtitulo={concesion.productoSlug} icono={<Undo2 className="size-5" />} textoBoton="Reactivar" onCerrar={onCerrar}
    texto="El cliente podrá volver a entrar con su mismo enlace y PIN." onConfirmar={async () => { await llamar("POST", `/api/concesiones/${concesion.id}`, { accion: "reactivar" }); onHecho(); }} />
);

export function DialogoRevocar({ concesion, cliente, onCerrar, onHecho }: { concesion: Concesion; cliente: string; onCerrar: () => void; onHecho: () => void }) {
  const [motivo, setMotivo] = useState("");
  const [entiendo, setEntiendo] = useState(false);
  const [tocado, setTocado] = useState(false);
  const { enviando, error, ejecutar } = useEnvio();
  const valido = motivoValido(motivo);
  async function enviar(ev: React.FormEvent) {
    ev.preventDefault(); setTocado(true);
    if (!valido || !entiendo) return;
    const r = await ejecutar(() => llamar("POST", `/api/concesiones/${concesion.id}`, { accion: "revocar", motivo: motivo.trim() }));
    if (r) { onHecho(); onCerrar(); }
  }
  return (
    <Dialogo titulo={`Revocar acceso de ${cliente}`} subtitulo={`${concesion.productoSlug} · acción irreversible`} icono={<ShieldAlert className="size-5" />} tono="peligro" onCerrar={onCerrar}>
      <form onSubmit={enviar} className="flex flex-col gap-4">
        <Aviso tipo="error" titulo="Atención: revocar es definitivo y NO devuelve el cupo.">
          El acceso deja de valer y no se puede reactivar. El vendedor no recupera el cupo consumido; solo el administrador puede reponerlo a mano.
        </Aviso>
        <Campo etiqueta="Motivo de revocación" error={tocado && !valido ? `Escribe al menos ${MOTIVO_MINIMO} letras.` : null} derecha="Queda en la auditoría">
          {(id) => <textarea id={id} className={`${claseInput} min-h-24 py-2`} value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={500} />}
        </Campo>
        <label className="flex cursor-pointer items-start gap-3 rounded-lg bg-soft p-3 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-[var(--c-bad)]" checked={entiendo} onChange={(e) => setEntiendo(e.target.checked)} />
          <span>Entiendo que esta acción es definitiva y no se puede deshacer.</span>
        </label>
        {tocado && !entiendo && <p role="alert" className="-mt-2 text-xs text-bad-text">Marca la casilla para continuar.</p>}
        {error && <Aviso tipo="error">{error}</Aviso>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Boton type="button" variante="secundario" onClick={onCerrar}>Cancelar</Boton>
          <Boton type="submit" variante="peligro" disabled={!entiendo} cargando={enviando}><Ban className="size-4" aria-hidden />Revocar definitivamente</Boton>
        </div>
      </form>
    </Dialogo>
  );
}

// ───────── Nuevo PIN (confirmar → mostrar una vez) ─────────
export function DialogoNuevoPin({ concesion, cliente, onCerrar, onHecho }: { concesion: Concesion; cliente: string; onCerrar: () => void; onHecho: () => void }) {
  const [pin, setPin] = useState<string | null>(null);
  const { enviando, error, ejecutar } = useEnvio();
  if (pin) {
    return (
      <Dialogo titulo="PIN nuevo" subtitulo={`${cliente} · ${concesion.productoSlug}`} icono={<KeyRound className="size-5" />} bloquear onCerrar={() => { onHecho(); onCerrar(); }}
        pie={<Boton variante="secundario" onClick={() => { onHecho(); onCerrar(); }}>Ya lo copié</Boton>}>
        <Aviso tipo="warn" titulo="SE MUESTRA UNA SOLA VEZ">El PIN anterior ya no sirve y el bloqueo, si lo había, se quitó. El enlace del cliente sigue siendo el mismo.</Aviso>
        <BloqueSecreto etiqueta="PIN nuevo (6 dígitos)" valor={pin} grande />
        <Boton variante="whatsapp" ancho onClick={() => copiar(mensajeWhatsApp({ cliente: cliente === "(Sin titular)" ? null : cliente, producto: concesion.productoSlug, pin }))}>
          <MessageCircle className="size-5" aria-hidden />Copiar mensaje para WhatsApp
        </Boton>
      </Dialogo>
    );
  }
  return (
    <Dialogo titulo="¿Generar un PIN nuevo?" subtitulo={`${cliente} · ${concesion.productoSlug}`} icono={<KeyRound className="size-5" />} onCerrar={onCerrar}
      pie={<><Boton variante="secundario" onClick={onCerrar}>Cancelar</Boton>
        <Boton cargando={enviando} onClick={async () => { const r = await ejecutar(() => llamar<{ pin: string }>("POST", `/api/concesiones/${concesion.id}`, { accion: "regenerar_pin" })); if (r) setPin(r.pin); }}>Generar PIN</Boton></>}>
      <p className="text-sm text-muted">El PIN actual dejará de servir. Si el cliente estaba bloqueado por intentos fallidos, se desbloquea.</p>
      {error && <Aviso tipo="error">{error}</Aviso>}
    </Dialogo>
  );
}

// ───────── Administración de asignaciones ─────────
export function DialogoCupo({ asignacion, onCerrar, onHecho }: { asignacion: Asignacion; onCerrar: () => void; onHecho: () => void }) {
  const [valor, setValor] = useState(String(asignacion.cupoTotal));
  const { enviando, error, ejecutar } = useEnvio();
  const n = Number(valor);
  const errorCampo = !Number.isInteger(n) || n < 0 ? "Escribe un número entero." : n < asignacion.cupoUsado ? `No puede ser menor a lo ya usado (${asignacion.cupoUsado}).` : null;
  async function enviar(ev: React.FormEvent) {
    ev.preventDefault();
    if (errorCampo) return;
    const r = await ejecutar(() => llamar("POST", `/api/asignaciones/${asignacion.id}`, { accion: "ajustar_cupo", cupo_total: n }));
    if (r) { onHecho(); onCerrar(); }
  }
  return (
    <Dialogo titulo="Cambiar cupo total" subtitulo={`${asignacion.productoNombre} · ${asignacion.vendedor}`} icono={<SlidersHorizontal className="size-5" />} onCerrar={onCerrar}>
      <form onSubmit={enviar} className="flex flex-col gap-4">
        <div className="flex items-center justify-between rounded-lg bg-soft p-3 text-sm"><span className="text-muted">Consumo actual</span><span className="font-mono font-semibold tnum">{asignacion.cupoUsado} emitidos</span></div>
        <Campo etiqueta="Nuevo cupo total" derecha={`Mínimo: ${asignacion.cupoUsado}`} error={errorCampo}>
          {(id) => <input id={id} type="number" inputMode="numeric" min={asignacion.cupoUsado} className={`${claseInput} font-mono text-lg font-semibold`} value={valor} onChange={(e) => setValor(e.target.value)} />}
        </Campo>
        {!errorCampo && <p className="text-sm text-muted">Margen restante para el vendedor: <b className="font-mono text-ok-text">{n - asignacion.cupoUsado} cupos libres</b></p>}
        {error && <Aviso tipo="error">{error}</Aviso>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Boton type="button" variante="secundario" onClick={onCerrar}>Cancelar</Boton><Boton type="submit" disabled={Boolean(errorCampo)} cargando={enviando}>Guardar nuevo cupo</Boton>
        </div>
      </form>
    </Dialogo>
  );
}

export function DialogoReponer({ asignacion, onCerrar, onHecho }: { asignacion: Asignacion; onCerrar: () => void; onHecho: () => void }) {
  const [cantidad, setCantidad] = useState("1");
  const [motivo, setMotivo] = useState("");
  const [tocado, setTocado] = useState(false);
  const { enviando, error, ejecutar } = useEnvio();
  const n = Number(cantidad);
  const errCant = !Number.isInteger(n) || n <= 0 ? "Escribe un entero mayor que 0." : n > asignacion.cupoUsado ? `No puede superar lo usado (${asignacion.cupoUsado}).` : null;
  const errMot = motivoValido(motivo) ? null : `Escribe al menos ${MOTIVO_MINIMO} letras.`;
  async function enviar(ev: React.FormEvent) {
    ev.preventDefault(); setTocado(true);
    if (errCant || errMot) return;
    const r = await ejecutar(() => llamar("POST", `/api/asignaciones/${asignacion.id}`, { accion: "reponer_cupo", cantidad: n, motivo: motivo.trim() }));
    if (r) { onHecho(); onCerrar(); }
  }
  return (
    <Dialogo titulo="Reponer cupo" subtitulo={`${asignacion.productoNombre} · ${asignacion.vendedor}`} icono={<RotateCcw className="size-5" />} onCerrar={onCerrar}>
      <form onSubmit={enviar} className="flex flex-col gap-4">
        <p className="text-sm text-muted">Devuelve cupos que se usaron, por ejemplo tras un reembolso. Los accesos ya emitidos no cambian.</p>
        <Campo etiqueta="Cantidad a reponer" derecha={`Usados: ${asignacion.cupoUsado}`} error={tocado ? errCant : null}>
          {(id) => <input id={id} type="number" inputMode="numeric" min={1} className={`${claseInput} font-mono`} value={cantidad} onChange={(e) => setCantidad(e.target.value)} />}
        </Campo>
        <Campo etiqueta="Motivo" derecha="Queda en la auditoría" error={tocado ? errMot : null}>
          {(id) => <textarea id={id} className={`${claseInput} min-h-20 py-2`} value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={500} />}
        </Campo>
        {error && <Aviso tipo="error">{error}</Aviso>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Boton type="button" variante="secundario" onClick={onCerrar}>Cancelar</Boton><Boton type="submit" cargando={enviando}>Reponer</Boton>
        </div>
      </form>
    </Dialogo>
  );
}

export const DialogoAsignacionAccion = ({ asignacion, accion, onCerrar, onHecho }: { asignacion: Asignacion; accion: "suspender" | "reactivar" | "retirar"; onCerrar: () => void; onHecho: () => void }) => {
  const t = {
    suspender: { titulo: "Suspender asignación", boton: "Suspender", tono: "aviso" as const, icono: <PauseCircle className="size-5" />, texto: "El vendedor no podrá emitir nuevos accesos. Los ya emitidos no se tocan." },
    reactivar: { titulo: "Reactivar asignación", boton: "Reactivar", tono: "normal" as const, icono: <Undo2 className="size-5" />, texto: "El vendedor vuelve a poder emitir con el cupo que le quede." },
    retirar: { titulo: "Retirar asignación", boton: "Retirar", tono: "peligro" as const, icono: <Trash2 className="size-5" />, texto: "Los accesos ya emitidos NO se tocan; solo se impide emitir nuevos. Esta acción no se puede deshacer (para volver a dar el producto se crea una asignación nueva)." },
  }[accion];
  return (
    <DialogoConfirmar titulo={t.titulo} subtitulo={`${asignacion.productoNombre} · ${asignacion.vendedor}`} icono={t.icono} tono={t.tono} texto={t.texto} textoBoton={t.boton} onCerrar={onCerrar}
      onConfirmar={async () => { await llamar("POST", `/api/asignaciones/${asignacion.id}`, { accion }); onHecho(); }} />
  );
};
