import { CABECERAS_EVENTO, EventoSchema, errorApp, firmarEntrega, verificarEntrega, type Evento } from "@plataforma/contratos";
import { and, eq } from "drizzle-orm";
import type { Ejecutor } from "../datos/conexion.ts";
import { apiKeysProducto, credenciales, eventosAplicados } from "../datos/esquema.ts";
import { aplicarCambio, type TipoCambio } from "../dominio/index.ts";
import type { Deps } from "./comun.ts";

/**
 * Receptor de eventos de gestion. Orden de las defensas:
 *  1. firma HMAC y marca de tiempo (anti-repetición: una captura vieja no sirve);
 *  2. el cuerpo cumple el contrato Zod y la clave de idempotencia de la cabecera coincide con la del evento;
 *  3. aplicación IDEMPOTENTE: la clave se guarda en `eventos_aplicados` en la MISMA transacción que el efecto,
 *     así un reintento nunca duplica ni se pierde a medias.
 */
export interface EntregaRecibida {
  readonly cuerpo: string;
  readonly firma: string | null;
  readonly marca: string | null;
  readonly idempotencia: string | null;
}

export async function recibirEvento(d: Deps, e: EntregaRecibida): Promise<{ estado: "aplicado" | "repetido"; confirmado: boolean }> {
  const v = verificarEntrega({ secreto: d.config.eventosSecreto, firma: e.firma, marca: e.marca, cuerpo: e.cuerpo, ahoraSegundos: Math.floor(d.reloj().getTime() / 1000) });
  if (v !== "ok") throw errorApp("firma_invalida", v);

  let json: unknown;
  try { json = JSON.parse(e.cuerpo); } catch { throw errorApp("entrada"); }
  const r = EventoSchema.safeParse(json);
  if (!r.success) throw errorApp("entrada");
  const evento = r.data;
  if (e.idempotencia !== evento.idempotency_key) throw errorApp("entrada", "idempotencia");

  const nuevo = await d.db.transaction(async (tx) => {
    const ins = await tx.insert(eventosAplicados).values({ idempotencyKey: evento.idempotency_key, tipo: evento.tipo, aplicadoEn: d.reloj() })
      .onConflictDoNothing().returning({ k: eventosAplicados.idempotencyKey });
    if (ins.length === 0) return false; // ya aplicado
    await aplicar(tx, evento, d.reloj());
    return true;
  });

  // La activación se confirma a gestion FUERA de la transacción. Si falla, respondemos error y gestion reenvía el evento
  // (que ya está aplicado) hasta que la confirmación llegue.
  let confirmado = true;
  if (evento.tipo === "credencial.emitida") confirmado = await confirmarActivacion(d, evento);
  return { estado: nuevo ? "aplicado" : "repetido", confirmado };
}

async function aplicar(tx: Ejecutor, ev: Evento, ahora: Date): Promise<void> {
  if (ev.tipo === "credencial.emitida") {
    const c = ev.carga;
    await tx.insert(credenciales).values({
      concesionId: c.concesion_id, productoSlug: c.producto_slug, productoOrigen: c.producto_origen, ttlTokenSegundos: c.ttl_token_segundos,
      hashToken: c.hash_token, hashPin: c.hash_pin, vence: c.vence ? new Date(c.vence) : null, estado: "ACTIVA",
      creadoEn: ahora, actualizadoEn: ahora,
    }).onConflictDoNothing({ target: credenciales.concesionId });
    return;
  }
  if (ev.tipo === "producto.apikey_emitida") {
    const k = ev.carga;
    if (k.reemplaza) await tx.update(apiKeysProducto).set({ estado: "REVOCADA" }).where(and(eq(apiKeysProducto.productoSlug, k.producto_slug), eq(apiKeysProducto.estado, "ACTIVA")));
    await tx.insert(apiKeysProducto).values({ productoSlug: k.producto_slug, hash: k.hash_api_key, creadaEn: ahora }).onConflictDoNothing({ target: apiKeysProducto.hash });
    return;
  }
  const [cred] = await tx.select().from(credenciales).where(eq(credenciales.concesionId, ev.carga.concesion_id)).for("update");
  // Llegó un cambio de una credencial que no conocemos: gestion lo reintentará (entrega en orden por concesión).
  if (!cred) throw errorApp("conflicto", "credencial_desconocida");
  if (ev.tipo === "credencial.pin_regenerado") {
    await tx.update(credenciales).set({ hashPin: ev.carga.hash_pin, pinFallosSeguidos: 0, bloqueadoHasta: null, actualizadoEn: ahora }).where(eq(credenciales.id, cred.id));
    return;
  }
  const n = aplicarCambio({ estado: cred.estado, versionSesion: cred.versionSesion }, ev.tipo as TipoCambio);
  await tx.update(credenciales).set({ estado: n.estado, versionSesion: n.versionSesion, actualizadoEn: ahora }).where(eq(credenciales.id, cred.id));
}

/** Avisa a gestion de que la credencial ya existe (ACTIVANDO → ACTIVA). Idempotente. Devuelve false si no pudo. */
async function confirmarActivacion(d: Deps, ev: Extract<Evento, { tipo: "credencial.emitida" }>): Promise<boolean> {
  const [fila] = await d.db.select().from(eventosAplicados).where(eq(eventosAplicados.idempotencyKey, ev.idempotency_key));
  if (fila?.confirmadoEn) return true;
  if (!d.config.gestionUrl) return true; // sin URL de gestion configurada no hay a quién confirmar
  const cuerpo = JSON.stringify({ concesion_id: ev.carga.concesion_id, evento_idempotency_key: ev.idempotency_key });
  const marca = Math.floor(d.reloj().getTime() / 1000);
  try {
    const res = await d.enviar(`${d.config.gestionUrl}/api/interno/activaciones`, {
      method: "POST",
      headers: { "content-type": "application/json", [CABECERAS_EVENTO.marcaTiempo]: String(marca), [CABECERAS_EVENTO.firma]: firmarEntrega(d.config.eventosSecreto, marca, cuerpo) },
      body: cuerpo, signal: AbortSignal.timeout(5000),
    });
    if (res.status < 200 || res.status >= 300) return false;
  } catch { return false; }
  await d.db.update(eventosAplicados).set({ confirmadoEn: d.reloj() }).where(eq(eventosAplicados.idempotencyKey, ev.idempotency_key));
  return true;
}

