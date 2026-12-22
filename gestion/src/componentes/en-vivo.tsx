"use client";
import { useEffect, useState } from "react";

type OyenteTema = (tema: string) => void;
type OyenteEstado = (reconectando: boolean) => void;

const oyentesTema = new Set<OyenteTema>();
const oyentesEstado = new Set<OyenteEstado>();
let fuente: EventSource | null = null;
let reconectandoActual = false;
let respaldoTimer: ReturnType<typeof setInterval> | null = null;

function emitirEstado(v: boolean) {
  reconectandoActual = v;
  for (const fn of oyentesEstado) fn(v);
}

function emitirTema(tema: string) {
  for (const fn of oyentesTema) fn(tema);
}

function conectarSiFalta() {
  if (typeof window === "undefined" || fuente) return;
  const es = new EventSource("/api/en-vivo");
  fuente = es;
  es.addEventListener("listo", () => {
    emitirEstado(false);
    if (respaldoTimer) { clearInterval(respaldoTimer); respaldoTimer = null; }
  });
  es.addEventListener("cambio", (ev) => {
    emitirTema(String((ev as MessageEvent).data || "general"));
  });
  es.onerror = () => {
    emitirEstado(true);
    if (!respaldoTimer) {
      respaldoTimer = setInterval(() => emitirTema("*"), 30_000);
    }
  };
}

export function suscribirTemas(temas: readonly string[], onCambio: () => void): () => void {
  conectarSiFalta();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const disparar = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; onCambio(); }, 300);
  };
  const fn: OyenteTema = (tema) => {
    if (tema === "*" || temas.includes(tema)) disparar();
  };
  oyentesTema.add(fn);
  const alVolver = () => { if (document.visibilityState === "visible") disparar(); };
  document.addEventListener("visibilitychange", alVolver);
  return () => {
    oyentesTema.delete(fn);
    document.removeEventListener("visibilitychange", alVolver);
    if (timer) clearTimeout(timer);
  };
}

export function useEstadoEnVivo(): boolean {
  const [reconectando, setReconectando] = useState(reconectandoActual);
  useEffect(() => {
    conectarSiFalta();
    oyentesEstado.add(setReconectando);
    return () => { oyentesEstado.delete(setReconectando); };
  }, []);
  return reconectando;
}
