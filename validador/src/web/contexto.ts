import { crearLogger, crearMetricas, type Limitador, type Logger, type Metricas } from "@plataforma/contratos";
import { leerConfig } from "../config/index.ts";
import { crearDb, leerConfigConexion } from "../datos/conexion.ts";
import { enviarPorDefecto, type Deps } from "../casos-uso/index.ts";
import { crearLimitadorValidador } from "./limitador.ts";

export interface Contexto {
  readonly deps: Deps; readonly log: Logger; readonly limitador: Limitador;
  readonly metricas: Metricas;
  /** Bearer para GET /metrics. Sin él, /metrics no existe (404). */
  readonly metricasToken: string | null;
}

let actual: Contexto | null = null;

/** Se crea una vez por instancia con el pool PROPIO del validador. Las pruebas la reemplazan con `fijarContexto`. */
export function contexto(): Contexto {
  if (actual) return actual;
  const { db } = crearDb(leerConfigConexion());
  const config = leerConfig();
  actual = { deps: { db, config, reloj: () => new Date(), enviar: enviarPorDefecto }, log: crearLogger({ servicio: "validador" }), limitador: crearLimitadorValidador(db, config.pinSecreto), metricas: crearMetricas("validador"), metricasToken: process.env.METRICAS_TOKEN && process.env.METRICAS_TOKEN.length >= 32 ? process.env.METRICAS_TOKEN : null };
  return actual;
}
export function fijarContexto(c: Contexto | null): void { actual = c; }
