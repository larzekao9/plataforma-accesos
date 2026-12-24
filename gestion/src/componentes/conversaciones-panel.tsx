"use client";
import { Bot, Hand, Lock, Send, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { llamar, mensajeDe } from "./api";
import { MedioChat } from "./medio-chat";
import { rutaDeMedio } from "./medio-chat-ruta";
import type { ConversacionListaPanel } from "./tipos";
import { Aviso, Boton, ErrorCarga, Esqueletos, Tarjeta, Vacio, claseInput } from "./ui";
import { fechaHora, hace, useLista } from "./utilidades";

interface MensajeChat {
  id: string;
  autor: "cliente" | "agente" | "persona" | "sistema";
  autorNombre?: string | null;
  tipo: string;
  texto: string;
  fecha: string;
  estado?: string;
  mediaId?: string | null;
  mediaUrl?: string | null;
}

const AUTOR: Record<MensajeChat["autor"], string> = { cliente: "Cliente", agente: "Agente", persona: "Persona", sistema: "Sistema" };
const ESTADO: Record<string, string> = { agente: "Atiende el agente", pide_persona: "Pide una persona", tomada: "La atiende una persona" };

const NIVEL = { caliente: "🔥 Caliente", tibio: "🙂 Tibio", frio: "❄️ Frío" };
const SEGUIMIENTO = { enviado: "recordatorio enviado", ya_tuvo: "ya tuvo su recordatorio", despues: "recordatorio en espera", no: "sin recordatorio" };

/** Con el archivo a la vista sobra decir «Foto» o «[sticker]»; sin él, al menos se nombra. */
function textoDe(m: MensajeChat): string {
  const texto = /^\[(foto|audio|video|sticker)\]$/.test(m.texto) ? "" : m.texto;
  if (texto || rutaDeMedio(m)) return texto;
  return m.texto || (m.tipo === "image" ? "Foto" : m.tipo === "video" ? "Video" : "Mensaje");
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

  const pedida = useRef<string | null>(null);
  const envio = useRef<string | null>(null);
  const fin = useRef<HTMLDivElement>(null);

  const abrir = useCallback(async (id: string) => {
    pedida.current = id;
    try {
      const d = await llamar<DetalleConversacion>("GET", `/api/ventas/conversaciones/${encodeURIComponent(id)}`);
      if (pedida.current === id) { setDetalle(d); setErrChat(null); } // si ya abrió otro chat, esta respuesta no cuenta
    } catch (e) { if (pedida.current === id) setErrChat(mensajeDe(e)); }
  }, []);
  function elegir(id: string) { if (id !== activa) { setActiva(id); setDetalle(null); setTexto(""); setErrChat(null); envio.current = null; } }

  // Se vuelve a pedir solo si cambió algo de ESTE chat: abrirlo marca leído y eso también avisa.
  const activaEnLista = datos?.find((c) => c.id === activa);
  const firma = activaEnLista ? `${activaEnLista.ultimoEn}|${activaEnLista.vistaPrevia}|${activaEnLista.estado}` : "";
  useEffect(() => { if (activa) void abrir(activa); }, [activa, firma, abrir]);
  const ultimo = detalle?.mensajes?.at(-1)?.id;
  useEffect(() => { fin.current?.scrollIntoView({ block: "nearest" }); }, [ultimo]);

  async function accion(tipo: "tomar" | "devolver" | "responder" | "olvidar") {
    if (!activa) return;
    if (tipo === "olvidar" && !window.confirm("El agente olvidará lo que sabe de este cliente y lo atenderá desde cero. Los mensajes se conservan. ¿Continuar?")) return;
    if (tipo === "responder") envio.current ??= crypto.randomUUID(); // reintentar no manda el mensaje dos veces
    setEnviando(true); setErrChat(null);
    try {
      await llamar("POST", `/api/ventas/conversaciones/${encodeURIComponent(activa)}`, tipo === "responder" ? { accion: tipo, texto, idempotencia: envio.current } : { accion: tipo });
      if (tipo === "responder") { setTexto(""); envio.current = null; }
      await abrir(activa);
      recargar();
    } catch (e) { setErrChat(mensajeDe(e)); } finally { setEnviando(false); }
  }

  const lista = datos ?? [];
  const convActiva = activaEnLista;
  const estadoActual = detalle?.conversacion?.estado ?? convActiva?.estado ?? "";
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
                <button key={c.id} onClick={() => elegir(c.id)} className={`w-full px-4 py-3 text-left transition hover:bg-soft ${activa === c.id ? "bg-primary-soft/60" : ""}`}>
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-sm font-semibold">{c.nombre ?? c.resourceId}</p>
                    {c.sinLeer > 0 && <span className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-bold text-on-primary">{c.sinLeer}</span>}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted">{c.vistaPrevia || "Sin mensajes"}</p>
                  {c.nivel && <p className="mt-1 text-[11px] font-semibold">{NIVEL[c.nivel]}{c.seguimiento ? <span className="font-normal text-muted">, {SEGUIMIENTO[c.seguimiento]}</span> : null}</p>}
                  <div className="mt-1 flex items-center justify-between text-[11px] text-muted">
                    <span>{ESTADO[c.estado] ?? c.estado}</span>
                    <span>{hace(c.ultimoEn)}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </Tarjeta>

        <Tarjeta className="flex min-h-[460px] min-w-0 flex-col gap-3">
          {!activa ? <Vacio titulo="Elige una conversación" texto="Selecciona un chat de la izquierda para ver el historial o responder." /> : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-borde pb-3">
                <div>
                  <p className="font-bold">{convActiva?.nombre ?? convActiva?.resourceId ?? activa}</p>
                  <p className="text-xs text-muted">{ESTADO[estadoActual] ?? "—"}{detalle?.conversacion?.tomadaPor ? `: ${detalle.conversacion.tomadaPor}` : ""}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {estadoActual !== "tomada" && <Boton chico variante="primario" cargando={enviando} onClick={() => accion("tomar")}><Hand className="size-3.5" aria-hidden />Tomar</Boton>}
                  {estadoActual !== "agente" && <Boton chico variante="secundario" cargando={enviando} onClick={() => accion("devolver")}><Bot className="size-3.5" aria-hidden />Devolver al agente</Boton>}
                  <Boton chico variante="peligro-suave" cargando={enviando} onClick={() => accion("olvidar")}><Trash2 className="size-3.5" aria-hidden />Olvidar</Boton>
                </div>
              </div>

              {errChat && <Aviso tipo="error" onCerrar={() => setErrChat(null)}>{errChat}</Aviso>}

              <div className="flex-1 space-y-2 overflow-y-auto rounded-lg bg-soft/60 p-3 max-h-[420px]">
                {(detalle?.mensajes ?? []).map((m) => (
                  <div key={m.id} className={`w-fit max-w-[80%] rounded-xl px-3 py-2 text-sm ${m.autor === "cliente" ? "bg-card border border-borde" : "ml-auto bg-primary text-on-primary"}`}>
                    <MedioChat mensaje={m} delCliente={m.autor === "cliente"} />
                    {textoDe(m) && <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{textoDe(m)}</p>}
                    <p className="mt-1 text-[11px] opacity-75">{m.autorNombre ?? AUTOR[m.autor]}, {fechaHora(m.fecha)}{m.estado === "failed" ? ". No se pudo enviar" : m.estado === "pending" ? ". Enviando" : ""}</p>
                  </div>
                ))}
                <div ref={fin} />
              </div>

              {!ventanaAbierta ? (
                <div className="flex items-center gap-2 rounded-lg bg-warn-soft p-3 text-xs text-warn-text">
                  <Lock className="size-4 shrink-0" aria-hidden />
                  Pasaron más de 24 h desde el último mensaje del cliente: WhatsApp bloquea mensajes libres hasta que vuelva a escribir.
                </div>
              ) : (
                <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (texto.trim()) void accion("responder"); }}>
                  <input className={claseInput} value={texto} onChange={(e) => { setTexto(e.target.value); envio.current = null; }} maxLength={4000} aria-label="Tu respuesta" placeholder="Escribe tu respuesta" />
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
