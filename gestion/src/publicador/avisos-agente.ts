import { createHmac } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import type { Db } from "../datos/conexion.ts";
import { ventaClientes } from "../datos/esquema.ts";
import { segundosDeEspera } from "../dominio/index.ts";
import { loggerSilencioso, type Logger } from "../registro/log.ts";

export type EnviarAviso = (
  url: string,
  init: { method: "POST"; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<{ status: number }>;

export interface OpcionesAvisosAgente {
  readonly db: Db;
  readonly agenteUrl: string;
  readonly agenteSecreto: string;
  readonly tenantId: string;
  readonly descifrarCanal: (cifrado: string) => string;
  readonly reloj: () => Date;
  readonly azar: () => number;
  readonly enviar: EnviarAviso;
  readonly lote?: number;
  readonly timeoutMs?: number;
  readonly log?: Logger;
}

export interface ResumenAvisosAgente { entregados: number; reintentos: number; fallidos: number }

interface FilaAviso {
  id: string;
  tipo: string;
  pedido_codigo: string | null;
  cliente_id: string | null;
  datos: Record<string, unknown>;
  intentos: number;
  creado_en: Date | string;
}

const RESERVA_SEGUNDOS = 60;
const VENTANA_MAXIMA_MS = 72 * 3600_000;

export function firmarAvisoAgente(secreto: string, timestamp: string, cuerpo: string): string {
  return `sha256=${createHmac("sha256", secreto).update(`${timestamp}.${cuerpo}`).digest("hex")}`;
}

export async function procesarAvisosAgente(o: OpcionesAvisosAgente): Promise<ResumenAvisosAgente> {
  const log = o.log ?? loggerSilencioso;
  const resumen: ResumenAvisosAgente = { entregados: 0, reintentos: 0, fallidos: 0 };
  const ahora = o.reloj();

  const r = await o.db.execute(sql`
    UPDATE gestion.avisos_agente
       SET proximo_intento = ${new Date(ahora.getTime() + RESERVA_SEGUNDOS * 1000).toISOString()}::timestamptz
     WHERE id IN (
       SELECT a.id FROM gestion.avisos_agente a
        WHERE a.estado = 'pendiente' AND a.proximo_intento <= ${ahora.toISOString()}::timestamptz
        ORDER BY a.creado_en ASC LIMIT ${o.lote ?? 20}
        FOR UPDATE OF a SKIP LOCKED)
    RETURNING id, tipo, pedido_codigo, cliente_id, datos, intentos, creado_en`);
  const filas = (Array.isArray(r) ? r : (r as { rows: unknown[] }).rows) as FilaAviso[];

  for (const f of filas) {
    let resourceId: string | null = null;
    if (f.cliente_id) {
      const [cli] = await o.db.select({ canalCifrado: ventaClientes.canalCifrado }).from(ventaClientes)
        .where(eq(ventaClientes.id, f.cliente_id));
      if (cli) resourceId = o.descifrarCanal(cli.canalCifrado);
    }

    const cuerpo = JSON.stringify({
      id: f.id,
      tipo: f.tipo,
      tenantId: o.tenantId,
      pedidoCodigo: f.pedido_codigo,
      resourceId,
      ocurridoEn: new Date(f.creado_en).toISOString(),
      datos: f.datos ?? {},
    });
    const ts = String(Math.floor(o.reloj().getTime() / 1000));
    const firma = firmarAvisoAgente(o.agenteSecreto, ts, cuerpo);

    let error: string | null = null;
    try {
      const res = await o.enviar(`${o.agenteUrl.replace(/\/+$/, "")}/arm/events`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Arm-Signature": firma,
          "X-Arm-Timestamp": ts,
          "X-Arm-Delivery-Id": f.id,
        },
        body: cuerpo,
        signal: AbortSignal.timeout(o.timeoutMs ?? 10_000),
      });
      if (res.status < 200 || res.status >= 300) error = `http_${res.status}`;
    } catch {
      error = "red";
    }

    if (error === null) {
      await o.db.execute(sql`UPDATE gestion.avisos_agente SET estado = 'entregado', ultimo_error = NULL, intentos = intentos + 1 WHERE id = ${f.id}`);
      resumen.entregados++;
    } else {
      const intentos = f.intentos + 1;
      const expirado = o.reloj().getTime() - new Date(f.creado_en).getTime() >= VENTANA_MAXIMA_MS;
      if (expirado) {
        await o.db.execute(sql`UPDATE gestion.avisos_agente SET estado = 'fallido', intentos = ${intentos}, ultimo_error = ${error} WHERE id = ${f.id}`);
        resumen.fallidos++;
      } else {
        const espera = segundosDeEspera(intentos, o.azar());
        const proximo = new Date(o.reloj().getTime() + espera * 1000);
        await o.db.execute(sql`UPDATE gestion.avisos_agente SET intentos = ${intentos}, proximo_intento = ${proximo.toISOString()}::timestamptz, ultimo_error = ${error} WHERE id = ${f.id}`);
        resumen.reintentos++;
      }
      log.warn("aviso agente fallido", { tipo: f.tipo, intentos, error });
    }
  }
  return resumen;
}
