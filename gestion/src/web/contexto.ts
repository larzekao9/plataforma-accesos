import { crearMetricas, type Metricas } from "@plataforma/contratos";
import { crearDb, leerConfigConexion } from "../datos/conexion.ts";
import { leerConfig } from "../config/index.ts";
import { generadorSeguro } from "../seguridad/aleatorio.ts";
import type { Deps } from "../casos-uso/index.ts";
import { crearLogger, type Logger } from "../registro/log.ts";
import type { Limitador } from "@plataforma/contratos";
import { crearLimitadorGestion } from "./limitador.ts";

/** Dependencias del servicio. Se crean una vez por instancia, con el pool propio de gestion. Las pruebas las reemplazan. */
export interface Contexto {
  readonly deps: Deps;
  readonly log: Logger;
  readonly limitador: Limitador;
  readonly metricas: Metricas;
  readonly cronSecreto: string | null;
  /** Cookie `Secure` (todo menos desarrollo local en http). */
  readonly cookieSegura: boolean;
}

let actual: Contexto | null = null;

export function contexto(): Contexto {
  if (actual) return actual;
  const { db } = crearDb(leerConfigConexion());
  const config = leerConfig();
  actual = {
    deps: { db, config, reloj: () => new Date(), gen: generadorSeguro },
    log: crearLogger({ servicio: "gestion" }),
    limitador: crearLimitadorGestion(db, config.pinSecreto),
    metricas: crearMetricas("gestion"),
    cronSecreto: process.env.CRON_SECRET && process.env.CRON_SECRET.length >= 32 ? process.env.CRON_SECRET : null,
    cookieSegura: process.env.NODE_ENV === "production",
  };
  return actual;
}

/** Solo para pruebas. */
export function fijarContexto(c: Contexto | null): void { actual = c; }
