// Punto de entrada del SDK: `crearValidador(config)` → `{ verificar, validarEnLinea, renovar, entrar }`.
//
//   const acceso = crearValidador({ validadorUrl, issuer, audience: "mi-producto", apiKey });
//   const r = await acceso.verificar(tokenRecibido);          // offline: firma + claims con el JWKS cacheado
//   if (!r.valido) return denegar(r.motivo);
//
// `verificar` NO llama a la plataforma en cada uso: baja el JWKS una vez y lo cachea.

import { crearClienteEnLinea } from "./en-linea.ts";
import { crearProveedorJwks } from "./jwks.ts";
import { verificarToken } from "./verificar.ts";
import type { ConfigValidador, ResultadoVerificacion } from "./tipos.ts";

export function crearValidador(config: ConfigValidador) {
  const proveedor = crearProveedorJwks(config);
  const enLinea = crearClienteEnLinea(config);
  const ahora = (): Date => (config.ahora ? config.ahora() : new Date());
  const base = { issuer: config.issuer, audience: config.audience };

  async function verificar(token: string): Promise<ResultadoVerificacion> {
    let jwks;
    try { jwks = await proveedor.obtener(); } catch {
      // Sin claves ni caché dentro de la gracia: no se concede acceso a ciegas.
      return { valido: false, motivo: "validador_no_disponible" };
    }
    const r = await verificarToken({ token, jwks, ...base, ahora: ahora() });
    if (r.valido || r.motivo !== "clave_no_encontrada") return r;

    // Un `kid` desconocido suele ser una ROTACIÓN de claves: se vuelve a pedir el JWKS (con límite de frecuencia) y se reintenta una vez.
    try { jwks = await proveedor.obtener({ forzar: true }); } catch { return r; }
    return verificarToken({ token, jwks, ...base, ahora: ahora() });
  }

  return { verificar, validarEnLinea: enLinea.validarEnLinea, renovar: enLinea.renovar, entrar: enLinea.entrar };
}

export type { ConfigValidador, MotivoNoValido, MotivoRechazo, ResultadoEnLinea, ResultadoEntrada, ResultadoRenovacion, ResultadoVerificacion } from "./tipos.ts";
