// Llamadas del producto al validador con su API key: `POST /v1/validar` y `POST /v1/renovar`.
// Cada llamada tiene tiempo máximo y pasa por un circuit breaker: si el validador falla, se responde
// `validador_no_disponible` al instante (en vez de colgar al cliente) y se vuelve a probar tras una pausa.

import { RenovarRespuestaSchema, ValidarRespuestaSchema } from "@plataforma/contratos";
import { crearCircuito, type Circuito } from "./circuito.ts";
import { conTiempo } from "./tiempo.ts";
import type { ConfigValidador, ResultadoEnLinea, ResultadoRenovacion } from "./tipos.ts";

export function crearClienteEnLinea(config: ConfigValidador, circuito?: Circuito) {
  const c = circuito ?? crearCircuito({ ahora: config.ahora });
  const fetchHttp = config.fetch ?? globalThis.fetch;
  const base = config.validadorUrl.replace(/\/+$/, "");

  /** Devuelve el JSON, "api_key_invalida" (401) o "no_disponible" (red, 5xx, circuito abierto, respuesta rara). */
  async function llamar(ruta: string, token: string): Promise<unknown | "api_key_invalida" | "no_disponible"> {
    if (!config.apiKey) throw new Error("falta la apiKey del producto en la configuración del SDK");
    if (!c.puedeEjecutar()) return "no_disponible";
    c.consumirIntentoMedioAbierto();
    try {
      const ctl = new AbortController();
      const r = await conTiempo((async () => {
        const resp = await fetchHttp(`${base}${ruta}`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${config.apiKey}` },
          body: JSON.stringify({ token }),
          signal: ctl.signal,
        });
        if (resp.status === 401) return "api_key_invalida" as const; // el servicio responde: no es una caída
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        return await resp.json();
      })(), config.timeoutMs ?? 3000, ctl);
      c.registrarExito();
      return r;
    } catch {
      c.registrarFallo();
      return "no_disponible";
    }
  }

  return {
    /** ¿Este token vale AHORA? Consulta el estado actual: la suspensión o revocación se nota al instante. */
    async validarEnLinea(token: string): Promise<ResultadoEnLinea> {
      const r = await llamar("/v1/validar", token);
      if (r === "no_disponible") return { valido: false, motivo: "validador_no_disponible" };
      if (r === "api_key_invalida") return { valido: false, motivo: "api_key_invalida" };
      const p = ValidarRespuestaSchema.safeParse(r);
      if (!p.success) return { valido: false, motivo: "validador_no_disponible" };
      return p.data.valido ? { valido: true, sub: p.data.sub, exp: p.data.exp, versionSesion: p.data.version_sesion } : { valido: false, motivo: p.data.motivo };
    },

    /** Pide un token nuevo (sin PIN) antes de que venza el actual. Falla si la credencial ya no está vigente. */
    async renovar(token: string): Promise<ResultadoRenovacion> {
      const r = await llamar("/v1/renovar", token);
      if (r === "no_disponible") return { renovado: false, motivo: "validador_no_disponible" };
      if (r === "api_key_invalida") return { renovado: false, motivo: "api_key_invalida" };
      const p = RenovarRespuestaSchema.safeParse(r);
      if (!p.success) return { renovado: false, motivo: "validador_no_disponible" };
      return p.data.renovado ? { renovado: true, token: p.data.token, exp: p.data.exp, versionSesion: p.data.version_sesion } : { renovado: false, motivo: p.data.motivo };
    },
  };
}
