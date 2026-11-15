import { CABECERAS_EVENTO, firmarEntrega } from "@plataforma/contratos";
import { sql } from "drizzle-orm";
import type { Db } from "../datos/conexion.ts";
import { INTENTOS_ATRASADO, segundosDeEspera } from "../dominio/index.ts";
import { loggerSilencioso, type Logger } from "../registro/log.ts";

/**
 * Worker del outbox. Entrega cada evento al validador por HTTP firmado (HMAC + marca de tiempo) con la clave de
 * idempotencia en una cabecera. Garantías:
 *  - varios workers a la vez no entregan lo mismo (reserva con FOR UPDATE SKIP LOCKED, sin transacción abierta durante el HTTP);
 *  - los eventos de UNA misma concesión salen en orden (un evento no sale mientras haya uno anterior sin entregar);
 *  - ante fallo: reintento con backoff exponencial y jitter; nunca se descarta un evento.
 */
export type Enviar = (url: string, init: { method: "POST"; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ status: number }>;

export interface OpcionesWorker {
  readonly db: Db;
  readonly validadorUrl: string;
  readonly eventosSecreto: string;
  readonly reloj: () => Date;
  /** Número en [0,1): el azar del jitter entra por aquí. */
  readonly azar: () => number;
  readonly enviar: Enviar;
  readonly lote?: number;
  readonly timeoutMs?: number;
  readonly log?: Logger;
}

export interface ResumenOutbox { entregados: number; fallidos: number; atrasados: number }

interface FilaOutbox { id: number; tipo: string; carga: unknown; idempotency_key: string; intentos: number }

/** Tiempo que un worker "reserva" un evento mientras lo entrega. Si el worker muere, el evento se reintenta pasado este plazo. */
export const RESERVA_SEGUNDOS = 60;

export async function procesarOutbox(o: OpcionesWorker): Promise<ResumenOutbox> {
  const log = o.log ?? loggerSilencioso;
  const resumen: ResumenOutbox = { entregados: 0, fallidos: 0, atrasados: 0 };
  const ahora = o.reloj();

  // 1) Reservar (transacción corta): FOR UPDATE SKIP LOCKED + adelantar `proximo_intento`. NO se mantiene ninguna
  //    transacción abierta durante el HTTP: la entrega puede tardar y el validador puede llamar de vuelta a gestion.
  const r = await o.db.execute(sql`
    UPDATE gestion.outbox SET proximo_intento = ${new Date(ahora.getTime() + RESERVA_SEGUNDOS * 1000).toISOString()}::timestamptz
     WHERE id IN (
       SELECT o.id FROM gestion.outbox o
        WHERE o.entregado_en IS NULL AND o.proximo_intento <= ${ahora.toISOString()}::timestamptz
          AND NOT EXISTS (SELECT 1 FROM gestion.outbox p
                           WHERE p.concesion_id IS NOT DISTINCT FROM o.concesion_id AND o.concesion_id IS NOT NULL
                             AND p.id < o.id AND p.entregado_en IS NULL)
        ORDER BY o.id LIMIT ${o.lote ?? 20}
        FOR UPDATE OF o SKIP LOCKED)
    RETURNING id, tipo, carga, idempotency_key, intentos`);
  const filas = ((Array.isArray(r) ? r : (r as { rows: unknown[] }).rows) as FilaOutbox[]).sort((a, b) => a.id - b.id);

  // 2) Entregar y anotar el resultado de cada evento.
  for (const f of filas) {
    const cuerpo = JSON.stringify(f.carga);
    const marca = Math.floor(o.reloj().getTime() / 1000);
    let error: string | null = null;
    try {
      const res = await o.enviar(`${o.validadorUrl}/v1/eventos`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [CABECERAS_EVENTO.marcaTiempo]: String(marca),
          [CABECERAS_EVENTO.firma]: firmarEntrega(o.eventosSecreto, marca, cuerpo),
          [CABECERAS_EVENTO.idempotencia]: f.idempotency_key,
        },
        body: cuerpo,
        signal: AbortSignal.timeout(o.timeoutMs ?? 5000),
      });
      if (res.status < 200 || res.status >= 300) error = `http_${res.status}`;
    } catch {
      error = "red"; // sin detalles: ni URL ni cuerpo en los logs
    }

    if (error === null) {
      await o.db.execute(sql`UPDATE gestion.outbox SET entregado_en = ${o.reloj().toISOString()}::timestamptz, ultimo_error = NULL, intentos = intentos + 1 WHERE id = ${f.id}`);
      resumen.entregados++;
    } else {
      const intentos = f.intentos + 1;
      const espera = segundosDeEspera(intentos, o.azar());
      const proximo = new Date(o.reloj().getTime() + espera * 1000);
      await o.db.execute(sql`UPDATE gestion.outbox SET intentos = ${intentos}, proximo_intento = ${proximo.toISOString()}::timestamptz, ultimo_error = ${error} WHERE id = ${f.id}`);
      resumen.fallidos++;
      if (intentos >= INTENTOS_ATRASADO) resumen.atrasados++;
      log.warn("entrega fallida", { evento: f.tipo, intentos, error, espera_s: espera });
    }
  }
  if (resumen.entregados || resumen.fallidos) log.info("outbox procesado", { ...resumen });
  return resumen;
}
