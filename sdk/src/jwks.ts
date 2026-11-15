// Proveedor de JWKS: fetch con caché (stale-if-error) y circuit breaker.
// Si el validador está caído se sigue usando el último JWKS conocido durante el periodo de gracia (degradación controlada).

import { type JSONWebKeySet } from "jose";
import { crearCircuito, type Circuito } from "./circuito.ts";
import { conTiempo } from "./tiempo.ts";
import type { ConfigValidador } from "./tipos.ts";

const RENOVAR_POR_DEFECTO_SEGUNDOS = 300;
const GRACIA_POR_DEFECTO_SEGUNDOS = 3_600;
/** Tras una rotación de claves llega un `kid` desconocido: se vuelve a pedir el JWKS, pero no más de una vez por este tiempo. */
const MINIMO_ENTRE_FORZADOS_SEGUNDOS = 30;

interface EntradaCache {
  readonly claves: JSONWebKeySet;
  readonly obtenidoEn: number; // epoch ms
}

export interface ProveedorJwks {
  /** Claves públicas actuales (ACTIVA + RETIRANDO). Lanza si no hay nada usable. `forzar` salta la caché (con límite de frecuencia). */
  obtener(opciones?: { forzar?: boolean }): Promise<JSONWebKeySet>;
}

export function crearProveedorJwks(config: ConfigValidador, circuito?: Circuito): ProveedorJwks {
  const c = circuito ?? crearCircuito({ ahora: config.ahora });
  const ahora = config.ahora ?? (() => new Date());
  const fetchHttp = config.fetch ?? globalThis.fetch;
  const renovarCadaMs = (config.renovarCadaSegundos ?? RENOVAR_POR_DEFECTO_SEGUNDOS) * 1000;
  const graciaMs = (config.graciaSegundos ?? GRACIA_POR_DEFECTO_SEGUNDOS) * 1000;
  const url = `${config.validadorUrl.replace(/\/+$/, "")}/.well-known/jwks.json`;

  let cache: EntradaCache | null = null;
  let enCurso: Promise<JSONWebKeySet> | null = null; // varias peticiones a la vez comparten UNA descarga

  const edad = () => (cache ? ahora().getTime() - cache.obtenidoEn : Infinity);

  async function descargar(): Promise<JSONWebKeySet> {
    c.consumirIntentoMedioAbierto();
    try {
      const ctl = new AbortController();
      const claves = await conTiempo((async () => {
        const resp = await fetchHttp(url, { cache: "no-store", signal: ctl.signal });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        return (await resp.json()) as JSONWebKeySet;
      })(), config.timeoutMs ?? 3000, ctl);
      if (!Array.isArray(claves.keys) || claves.keys.length === 0) throw new Error("jwks_vacio");
      cache = { claves, obtenidoEn: ahora().getTime() };
      c.registrarExito();
      return claves;
    } catch (e) {
      c.registrarFallo();
      if (cache && edad() <= graciaMs) return cache.claves; // stale-if-error
      throw new Error(`validador_no_disponible (${e instanceof Error ? e.message : String(e)})`);
    }
  }

  async function obtener(opciones: { forzar?: boolean } = {}): Promise<JSONWebKeySet> {
    const fresca = edad() <= renovarCadaMs;
    if (fresca && !opciones.forzar) return cache!.claves;
    if (fresca && opciones.forzar && edad() < MINIMO_ENTRE_FORZADOS_SEGUNDOS * 1000) return cache!.claves;

    if (!c.puedeEjecutar()) {
      if (cache && edad() <= graciaMs) return cache.claves; // circuito abierto: ni se intenta
      throw new Error("validador_no_disponible (circuito abierto)");
    }
    enCurso ??= descargar().finally(() => { enCurso = null; });
    return enCurso;
  }

  return { obtener };
}

export type { Circuito };
