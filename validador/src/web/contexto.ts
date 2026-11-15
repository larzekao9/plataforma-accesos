import { crearLimitador, crearLogger, type Limitador, type Logger } from "@plataforma/contratos";
import { leerConfig } from "../config/index.ts";
import { crearDb, leerConfigConexion } from "../datos/conexion.ts";
import { enviarPorDefecto, type Deps } from "../casos-uso/index.ts";

export interface Contexto { readonly deps: Deps; readonly log: Logger; readonly limitador: Limitador }

let actual: Contexto | null = null;

/** Se crea una vez por instancia con el pool PROPIO del validador. Las pruebas la reemplazan con `fijarContexto`. */
export function contexto(): Contexto {
  if (actual) return actual;
  const { db } = crearDb(leerConfigConexion());
  actual = { deps: { db, config: leerConfig(), reloj: () => new Date(), enviar: enviarPorDefecto }, log: crearLogger({ servicio: "validador" }), limitador: crearLimitador() };
  return actual;
}
export function fijarContexto(c: Contexto | null): void { actual = c; }
