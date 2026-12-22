"use client";
import { Bot, Hand, Lock, Send, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { llamar, mensajeDe } from "./api";
import type { ConversacionListaPanel } from "./tipos";
import { Aviso, Boton, ErrorCarga, Esqueletos, Tarjeta, Vacio, claseInput } from "./ui";
import { fechaHora, hace, useLista } from "./utilidades";

interface MensajeChat {
  id: string;
  autor: "cliente" | "agente" | "persona" | "sistema";
  autorNombre?: string | null;
  texto: string;
  fecha: string;
}

interface DetalleConversacion {
  conversacion?: { id: string; estado: string; ventana24hAbierta?: boolean; tomadaPor?: string | null; nombre?: string | null };
  mensajes?: MensajeChat[];
}

export function ConversacionesPanel({ inicial }: { inicial?: string }) {
  const { datos, error, cargando, recargar } = useLista<ConversacionListaPanel>("/api/ventas/conversaciones", ["conversaciones"]);
  const [activa, setActiva] = useState<string | null>(inicial ?? null);
  const [detalle, setDetalle] = useState<DetalleConversacion | null>(null);
  const [errChat, setErrChat] = useState<string | null>(null);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);

  async function abrir(id: string) {
    setActiva(id); setErrChat(null);
    try {
      const d = await llamar<DetalleConversacion>("GET", `/api/ventas/conversaciones/${encodeURIComponent(id)}`);
      setDetalle(d);
    } catch (e) { setErrChat(mensajeDe(e)); }
  }

  useEffect(() => {
    if (activa) { void abrir(activa); }
  }, [activa, datos]);

  async function accion(tipo: "tomar" | "devolver" | "responder" | "olvidar") {
    if (!activa) return;
    setEnviando(true); setErrChat(null);
    try {
      await llamar("POST", `/api/ventas/conversaciones/${encodeURIComponent(activa)}`, tipo === "responder" ? { accion: tipo, texto } : { accion: tipo });
      if (tipo === "responder") setTexto("");
      await abrir(activa);
      recargar();
    } catch (e) { setErrChat(mensajeDe(e)); } finally { setEnviando(false); }
  }

  const lista = datos ?? [];
  const convActiva = lista.find((c) => c.id === activa);
  const ventanaAbierta = detalle?.conversacion?.ventana24hAbierta ?? true;

  return (
    <div className="space-y-4">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-primary-strong">Atención humana</p>
        <h1 className="text-2xl font-bold tracking-tight">Conversaciones</h1>
      </div>

      {cargando && !datos && <Esqueletos n={2} />}
      {error && <ErrorCarga mensaje={error} onReintentar={recargar} />}

      <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
        <Tarjeta className="!p-0 overflow-hidden">
          <div className="border-b border-borde px-4 py-3 text-xs font-semibold uppercase tracking-wider text-muted">Chats ({lista.length})</div>
          {lista.length === 0 ? <div className="p-4"><Vacio titulo="Sin conversaciones." texto="Cuando alguien escriba por WhatsApp aparecerá aquí." /></div> : (
            <div className="divide-y divide-borde max-h-[65vh] overflow-y-auto">
              {lista.map((c) => (
                <button key={c.id} onClick={() => setActiva(c.id)} className={`w-full px-4 py-3 text-left transition hover:bg-soft ${activa === c.id ? "bg-primary-soft/60" : ""}`}>
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-sm font-semibold">{c.nombre ?? c.resourceId}</p>
                    {c.sinLeer > 0 && <span className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-bold text-on-primary">{c.sinLeer}</span>}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted">{c.vistaPrevia || "Sin mensajes"}</p>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-muted">
                    <span className="uppercase">{c.estado === "pide_persona" ? "Pide persona" : c.estado}</span>
                    <span>{hace(c.ultimoEn)}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </Tarjeta>

        <Tarjeta className="flex min-h-[460px] flex-col gap-3">
          {!activa ? <Vacio titulo="Elige una conversación" texto="Selecciona un chat de la izquierda para ver el historial o responder." /> : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-borde pb-3">
                <div>
                  <p className="font-bold">{convActiva?.nombre ?? convActiva?.resourceId ?? activa}</p>
                  <p className="text-xs text-muted">Estado: {convActiva?.estado ?? detalle?.conversacion?.estado ?? "—"}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Boton chico variante="primario" cargando={enviando} onClick={() => accion("tomar")}><Hand className="size-3.5" aria-hidden />Tomar</Boton>
                  <Boton chico variante="secundario" cargando={enviando} onClick={() => accion("devolver")}><Bot className="size-3.5" aria-hidden />Devolver al agente</Boton>
                  <Boton chico variante="peligro-suave" cargando={enviando} onClick={() => accion("olvidar")}><Trash2 className="size-3.5" aria-hidden />Olvidar</Boton>
                </div>
              </div>

              {errChat && <Aviso tipo="error" onCerrar={() => setErrChat(null)}>{errChat}</Aviso>}

              <div className="flex-1 space-y-2 overflow-y-auto rounded-lg bg-soft/60 p-3 max-h-[420px]">
                {(detalle?.mensajes ?? []).map((m) => (
                  <div key={m.id} className={`max-w-[80%] rounded-xl px-3 py-2 text-sm ${m.autor === "cliente" ? "bg-card border border-borde" : "ml-auto bg-primary text-on-primary"}`}>
                    <p className="whitespace-pre-wrap">{m.texto}</p>
                    <p className="mt-1 text-[10px] opacity-75">{m.autorNombre ?? m.autor} · {fechaHora(m.fecha)}</p>
                  </div>
                ))}
              </div>

              {!ventanaAbierta ? (
                <div className="flex items-center gap-2 rounded-lg bg-warn-soft p-3 text-xs text-warn-text">
                  <Lock className="size-4 shrink-0" aria-hidden />
                  Pasaron más de 24 h desde el último mensaje del cliente: WhatsApp bloquea mensajes libres hasta que vuelva a escribir.
                </div>
              ) : (
                <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (texto.trim()) void accion("responder"); }}>
                  <input className={claseInput} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Escribe tu respuesta como persona…" />
                  <Boton type="submit" cargando={enviando} disabled={!texto.trim()}><Send className="size-4" aria-hidden />Responder</Boton>
                </form>
              )}
            </>
          )}
        </Tarjeta>
      </div>
    </div>
  );
}
