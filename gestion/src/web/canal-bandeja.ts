import { createHmac } from "node:crypto";
import type { ConfigGestion } from "../config/index.ts";

/**
 * Cliente HTTP firmado gestion → agente (`/arm/bandeja/*`).
 * Firma: `sha256=HMAC(secreto, "<ts>.<MÉTODO> <ruta>\n<tenant>\n<cuerpo>")`.
 * El navegador nunca habla directamente con el agente.
 */
export function firmarLlamadaBandeja(
  secreto: string,
  timestamp: string,
  metodo: string,
  rutaConQuery: string,
  tenantId: string,
  cuerpo: string,
): string {
  const payload = `${timestamp}.${metodo.toUpperCase()} ${rutaConQuery}\n${tenantId}\n${cuerpo}`;
  return `sha256=${createHmac("sha256", secreto).update(payload).digest("hex")}`;
}

export type ResultadoBandeja<T> =
  | { readonly ok: true; readonly datos: T }
  | { readonly ok: false; readonly estado: number; readonly motivo: string; readonly mensaje: string };

export async function llamarBandejaAgente<T>(
  config: ConfigGestion,
  metodo: "GET" | "POST",
  rutaConQuery: string,
  cuerpoObj?: Record<string, unknown>,
  ahora = new Date(),
  fetchFn: typeof fetch = fetch,
): Promise<ResultadoBandeja<T>> {
  if (!config.agenteUrl || !config.agenteSecreto) {
    return { ok: false, estado: 503, motivo: "agente_no_configurado", mensaje: "El agente no está configurado en este servidor." };
  }
  const tenantId = config.ventasTenant ?? "kaxor";
  const cuerpo = cuerpoObj !== undefined ? JSON.stringify(cuerpoObj) : "";
  const ts = String(Math.floor(ahora.getTime() / 1000));
  const firma = firmarLlamadaBandeja(config.agenteSecreto, ts, metodo, rutaConQuery, tenantId, cuerpo);

  try {
    const resp = await fetchFn(`${config.agenteUrl}${rutaConQuery}`, {
      method: metodo,
      headers: {
        "X-Tenant-Id": tenantId,
        "X-Arm-Timestamp": ts,
        "X-Arm-Signature": firma,
        ...(cuerpo ? { "Content-Type": "application/json" } : {}),
      },
      ...(cuerpo ? { body: cuerpo } : {}),
      signal: AbortSignal.timeout(5000),
    });
    if (resp.status === 404) {
      return { ok: false, estado: 404, motivo: "no_existe", mensaje: "La conversación no existe en el agente." };
    }
    if (resp.status === 409) {
      const txt = await resp.text();
      if (txt.includes("ventana_cerrada")) {
        return {
          ok: false,
          estado: 409,
          motivo: "ventana_cerrada",
          mensaje: "Pasaron más de 24 h desde el último mensaje del cliente: no se puede enviar texto libre.",
        };
      }
      return { ok: false, estado: 409, motivo: "conflicto", mensaje: txt || "Conflicto al ejecutar acción." };
    }
    if (!resp.ok) {
      return { ok: false, estado: 502, motivo: "agente_error", mensaje: `El agente respondió ${resp.status}.` };
    }
    const datos = (await resp.json()) as T;
    return { ok: true, datos };
  } catch {
    return { ok: false, estado: 503, motivo: "agente_no_disponible", mensaje: "No se pudo conectar con el agente." };
  }
}
