"use client";
import { ArrowLeft, Bell, BellOff, Bot, Check, Clock, Hand, Lock, Receipt, Search, Send, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { llamar, mensajeDe } from "./api";
import { GRUPOS, buscar, grupoDe, quePaso, recordatorioDe, type Grupo, type TextoRecordatorio } from "./conversaciones-vista";
import { MedioChat } from "./medio-chat";
import { rutaDeMedio } from "./medio-chat-ruta";
import type { ConversacionListaPanel, Vista } from "./tipos";
import { Aviso, Boton, ErrorCarga, Esqueletos, Pildoras, Tarjeta, Vacio, claseInput } from "./ui";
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

const ICONO: Record<TextoRecordatorio["tipo"], typeof Clock> = { sale: Clock, enviado: Check, apagado: BellOff, ninguno: BellOff };
const ORDEN = Object.keys(GRUPOS) as Grupo[];

function Recordatorio({ r }: { r: TextoRecordatorio }) {
  const Icono = ICONO[r.tipo];
  return <span className={`inline-flex items-center gap-1 ${r.tipo === "sale" ? "font-semibold text-primary-strong" : ""}`}><Icono className="size-3.5 shrink-0" aria-hidden />{r.texto}</span>;
}

function Etiqueta({ grupo }: { grupo: Grupo }) {
  return <span className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${GRUPOS[grupo].clase}`}>{GRUPOS[grupo].etiqueta}</span>;
}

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

export function ConversacionesPanel({ inicial, ir }: { inicial?: string; ir: (v: Vista) => void }) {
  const { datos, error, cargando, recargar } = useLista<ConversacionListaPanel>("/api/ventas/conversaciones", ["conversaciones"]);
  const [activa, setActiva] = useState<string | null>(inicial ?? null);
  const [detalle, setDetalle] = useState<DetalleConversacion | null>(null);
  const [errChat, setErrChat] = useState<string | null>(null);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [filtro, setFiltro] = useState<Grupo | "todos">("todos");
  const [busqueda, setBusqueda] = useState("");
  const [, setMinuto] = useState(0);
  useEffect(() => { const t = setInterval(() => setMinuto((n) => n + 1), 60_000); return () => clearInterval(t); }, []); // las horas se mantienen al día

  const pedida = useRef<string | null>(null);
  const envio = useRef<string | null>(null);
  const recordar = useRef<string | null>(null);
  const fin = useRef<HTMLDivElement>(null);

  const abrir = useCallback(async (id: string) => {
    pedida.current = id;
    try {
      const d = await llamar<DetalleConversacion>("GET", `/api/ventas/conversaciones/${encodeURIComponent(id)}`);
      if (pedida.current === id) { setDetalle(d); setErrChat(null); } // si ya abrió otro chat, esta respuesta no cuenta
    } catch (e) { if (pedida.current === id) setErrChat(mensajeDe(e)); }
  }, []);
  function elegir(id: string | null) { if (id !== activa) { setActiva(id); setDetalle(null); setTexto(""); setErrChat(null); envio.current = null; recordar.current = null; } }

  // Se vuelve a pedir solo si cambió algo de ESTE chat: abrirlo marca leído y eso también avisa.
  const activaEnLista = datos?.find((c) => c.id === activa);
  const firma = activaEnLista ? `${activaEnLista.ultimoEn}|${activaEnLista.vistaPrevia}|${activaEnLista.estado}` : "";
  useEffect(() => { if (activa) void abrir(activa); }, [activa, firma, abrir]);
  const ultimo = detalle?.mensajes?.at(-1)?.id;
  useEffect(() => { fin.current?.scrollIntoView({ block: "nearest" }); }, [ultimo]);

  async function accion(tipo: "tomar" | "devolver" | "responder" | "olvidar" | "recordar" | "silenciar" | "reanudar") {
    if (!activa) return;
    if (tipo === "olvidar" && !window.confirm("El agente olvidará lo que sabe de este cliente y lo atenderá desde cero. Los mensajes se conservan. ¿Continuar?")) return;
    if (tipo === "recordar" && !window.confirm("Se le manda ahora mismo un recordatorio por WhatsApp. ¿Continuar?")) return;
    if (tipo === "recordar") recordar.current ??= crypto.randomUUID();
    if (tipo === "responder") envio.current ??= crypto.randomUUID(); // reintentar no manda el mensaje dos veces
    setEnviando(true); setErrChat(null);
    try {
      await llamar("POST", `/api/ventas/conversaciones/${encodeURIComponent(activa)}`, tipo === "responder" ? { accion: tipo, texto, idempotencia: envio.current } : tipo === "recordar" ? { accion: tipo, idempotencia: recordar.current } : { accion: tipo });
      if (tipo === "recordar") recordar.current = null;
      if (tipo === "responder") { setTexto(""); envio.current = null; }
      await abrir(activa);
      recargar();
    } catch (e) { setErrChat(mensajeDe(e)); } finally { setEnviando(false); }
  }

  const todos = datos ?? [];
  const encontrados = buscar(todos, busqueda);
  const cuantos = (g: Grupo) => encontrados.filter((c) => grupoDe(c) === g).length;
  const lista = filtro === "todos" ? encontrados : encontrados.filter((c) => grupoDe(c) === filtro);
  const convActiva = activaEnLista;
  const grupo = convActiva ? grupoDe(convActiva) : null;
  const aviso = convActiva ? recordatorioDe(convActiva) : null;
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

      <div className={activa ? "hidden lg:block" : ""}>
        <Pildoras valor={filtro} onCambiar={setFiltro} opciones={[
          { valor: "todos" as const, etiqueta: "Todos", n: encontrados.length },
          ...ORDEN.map((g) => ({ valor: g, etiqueta: GRUPOS[g].filtro, n: cuantos(g) })).filter((o) => o.n > 0 || o.valor === filtro),
        ]} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
        <Tarjeta className={`!p-0 overflow-hidden ${activa ? "hidden lg:block" : ""}`}>
          <label className="flex items-center gap-2 border-b border-borde px-4 py-3 text-muted">
            <Search className="size-4 shrink-0" aria-hidden />
            <input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} aria-label="Buscar un chat" placeholder="Buscar por nombre, teléfono o pedido" className="w-full bg-transparent text-sm text-texto outline-none placeholder:text-muted" />
          </label>
          {lista.length === 0 ? <div className="p-4">{todos.length ? <Vacio titulo="Ningún chat aquí." texto="Prueba con otro filtro u otra búsqueda." /> : <Vacio titulo="Sin conversaciones." texto="Cuando alguien escriba por WhatsApp aparecerá aquí." />}</div> : (
            <div className="divide-y divide-borde max-h-[65vh] overflow-y-auto">
              {lista.map((c) => { const r = recordatorioDe(c); return (
                <button key={c.id} onClick={() => elegir(c.id)} className={`w-full px-4 py-3 text-left transition hover:bg-soft ${activa === c.id ? "bg-primary-soft/60" : ""}`}>
                  <div className="flex items-center justify-between gap-2">
                    <p className="min-w-0 truncate text-sm font-semibold">{c.sinLeer > 0 && <span className="mr-1.5 rounded-full bg-primary px-1.5 py-0.5 text-[11px] font-bold text-on-primary">{c.sinLeer}</span>}{c.nombre ?? c.resourceId}</p>
                    <Etiqueta grupo={grupoDe(c)} />
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-muted">{quePaso(c)}</p>
                  <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-muted">
                    <span className="min-w-0 truncate">{c.estado === "tomada" ? `La atiende ${c.tomadaPor ?? "una persona"}` : r ? <Recordatorio r={r} /> : ""}</span>
                    <span className="shrink-0">{hace(c.ultimoEn)}</span>
                  </div>
                </button>
              ); })}
            </div>
          )}
        </Tarjeta>

        <Tarjeta className={`min-h-[460px] min-w-0 flex-col gap-3 ${activa ? "flex" : "hidden lg:flex"}`}>
          {!activa ? <Vacio titulo="Elige una conversación" texto="Selecciona un chat de la izquierda para ver el historial o responder." /> : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-borde pb-3">
                <div>
                  <button type="button" onClick={() => elegir(null)} className="mb-1 inline-flex min-h-9 items-center gap-1 text-[13px] font-semibold text-primary-strong lg:hidden"><ArrowLeft className="size-4" aria-hidden />Todos los chats</button>
                  <p className="font-bold">{convActiva?.nombre ?? convActiva?.resourceId ?? activa}</p>
                  <p className="text-xs text-muted">{ESTADO[estadoActual] ?? "—"}{detalle?.conversacion?.tomadaPor ? `: ${detalle.conversacion.tomadaPor}` : ""}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {estadoActual !== "tomada" && <Boton chico variante="primario" cargando={enviando} onClick={() => accion("tomar")}><Hand className="size-3.5" aria-hidden />Atender yo</Boton>}
                  {estadoActual !== "agente" && <Boton chico variante="secundario" cargando={enviando} onClick={() => accion("devolver")}><Bot className="size-3.5" aria-hidden />Devolver al agente</Boton>}
                  <Boton chico variante="peligro-suave" cargando={enviando} onClick={() => accion("olvidar")}><Trash2 className="size-3.5" aria-hidden />Olvidar</Boton>
                </div>
              </div>

              {convActiva && grupo && (
                <div className="rounded-lg border border-borde bg-soft/60 p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2"><Etiqueta grupo={grupo} /><span className="min-w-0">{grupo === "nuevo" && !convActiva.resumen ? "Está conversando con el agente" : quePaso(convActiva)}</span></div>
                  {aviso && convActiva.estado !== "tomada" && <p className="mt-1.5 text-xs text-muted"><Recordatorio r={aviso} /></p>}
                  <div className="mt-2 flex flex-wrap gap-2 empty:hidden">
                    {convActiva.pedido && <Boton chico variante="secundario" onClick={() => ir("ventas")}><Receipt className="size-3.5" aria-hidden />{convActiva.pedido.situacion === "por_revisar" ? "Revisar el pago" : "Ver en Ventas"}</Boton>}
                    {aviso && convActiva.estado === "agente" && grupo !== "te_necesita" && grupo !== "compro" && grupo !== "frio" && (aviso.tipo === "apagado"
                      ? <Boton chico variante="secundario" cargando={enviando} onClick={() => accion("reanudar")}><Bell className="size-3.5" aria-hidden />Volver a recordar</Boton>
                      : <>
                          {ventanaAbierta && <Boton chico variante="secundario" cargando={enviando} onClick={() => accion("recordar")}><Send className="size-3.5" aria-hidden />Enviar ahora</Boton>}
                          <Boton chico variante="secundario" cargando={enviando} onClick={() => accion("silenciar")}><BellOff className="size-3.5" aria-hidden />No recordar</Boton>
                        </>)}
                  </div>
                </div>
              )}

              {errChat && <Aviso tipo="error" onCerrar={() => setErrChat(null)}>{errChat}</Aviso>}

              <div className="flex-1 space-y-2 overflow-y-auto rounded-lg bg-soft/60 p-3 max-h-[420px]">
                {(detalle?.mensajes ?? []).map((m) => m.id.startsWith("lead-") ? (
                  <p key={m.id} className="mx-auto w-fit max-w-[90%] whitespace-pre-wrap rounded-lg border border-dashed border-borde px-3 py-2 text-center text-xs text-muted">{m.texto}<br />{m.autorNombre}, {fechaHora(m.fecha)}</p>
                ) : (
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
