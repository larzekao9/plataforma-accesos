import { hashPin, hashToken, hexIguales } from "@plataforma/contratos";
import { eq } from "drizzle-orm";
import { credenciales } from "../datos/esquema.ts";
import { minutosRestantes, motivoDeRechazo, pinAcertado, registrarFallo, type MotivoRechazo } from "../dominio/index.ts";
import { firmarToken } from "../seguridad/tokens.ts";
import { claveActiva } from "./claves.ts";
import type { Deps } from "./comun.ts";

export type ResultadoPin =
  | { tipo: "ok"; token: string; destino: string; exp: number }
  | { tipo: "incorrecto" }
  | { tipo: "bloqueado"; minutos: number }
  | { tipo: "rechazado"; motivo: Exclude<MotivoRechazo, "bloqueado"> };

/**
 * Portal del cliente: link + PIN. El link es el token de 256 bits (solo su hash está en la base).
 * - Token desconocido y PIN incorrecto responden IGUAL (y con el mismo trabajo de cálculo): no se puede sondear qué links existen.
 * - Bloqueo progresivo por credencial. La fila se bloquea (FOR UPDATE) mientras se verifica: intentos en paralelo
 *   no pueden "adelantarse" al bloqueo.
 * - El estado (suspendida/revocada/vencida) solo se revela a quien ya acertó el PIN.
 * La usan el portal de la plataforma y `POST /v1/entrar` (el PIN pedido dentro del producto): una sola lógica para ambos.
 */
export async function intentarPin(d: Deps, tokenEnlace: string, pin: string, slugEsperado?: string): Promise<ResultadoPin> {
  const firmar = await claveActiva(d);
  const ahora = d.reloj();

  const resultado = await d.db.transaction(async (tx): Promise<ResultadoPin | { tipo: "emitir"; sub: string; aud: string; ttl: number; destino: string }> => {
    const [c] = await tx.select().from(credenciales).where(eq(credenciales.hashToken, hashToken(tokenEnlace))).for("update");
    // Con `slugEsperado` (el PIN se pidió dentro de un producto) el enlace debe ser de ESE producto: si no, se trata como inexistente
    // (misma respuesta, sin tocar contadores): un producto no puede sondear ni bloquear los enlaces de otro.
    if (!c || (slugEsperado !== undefined && c.productoSlug !== slugEsperado)) {
      hashPin("relleno", "relleno", pin); // mismo coste de cálculo que un PIN real
      return { tipo: "incorrecto" };
    }
    if (c.bloqueadoHasta && ahora.getTime() < c.bloqueadoHasta.getTime()) {
      return { tipo: "bloqueado", minutos: minutosRestantes(c.bloqueadoHasta, ahora) };
    }
    if (!hexIguales(hashPin(d.config.pinSecreto, c.concesionId, pin), c.hashPin)) {
      const n = registrarFallo({ fallosSeguidos: c.pinFallosSeguidos, bloqueadoHasta: c.bloqueadoHasta }, ahora);
      await tx.update(credenciales).set({ pinFallosSeguidos: n.fallosSeguidos, bloqueadoHasta: n.bloqueadoHasta, actualizadoEn: ahora }).where(eq(credenciales.id, c.id));
      return n.bloqueadoHasta && n.bloqueadoHasta.getTime() > ahora.getTime()
        ? { tipo: "bloqueado", minutos: minutosRestantes(n.bloqueadoHasta, ahora) }
        : { tipo: "incorrecto" };
    }
    const limpio = pinAcertado();
    await tx.update(credenciales).set({ pinFallosSeguidos: limpio.fallosSeguidos, bloqueadoHasta: limpio.bloqueadoHasta, actualizadoEn: ahora }).where(eq(credenciales.id, c.id));
    const motivo = motivoDeRechazo({ estado: c.estado, vence: c.vence, bloqueadoHasta: null }, ahora);
    if (motivo && motivo !== "bloqueado") return { tipo: "rechazado", motivo };
    return { tipo: "emitir", sub: c.concesionId, aud: c.productoSlug, ttl: c.ttlTokenSegundos, destino: c.productoOrigen };
  });

  if (resultado.tipo !== "emitir") return resultado;
  const { token, reclamos } = await firmarToken({ iss: d.config.issuer, aud: resultado.aud, sub: resultado.sub, ttlSegundos: resultado.ttl }, firmar.kid, firmar.clave, ahora);
  return { tipo: "ok", token, destino: resultado.destino, exp: reclamos.exp };
}
