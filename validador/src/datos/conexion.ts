import { drizzle } from "drizzle-orm/postgres-js";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import postgres from "postgres";
import * as esquema from "./esquema.ts";

/**
 * Base de datos de VALIDADOR. Regla de aislamiento (docs/PLAN_ARQUITECTURA.md §3):
 *  - cadena y pool PROPIOS de este servicio: `VALIDADOR_DATABASE_URL` / `VALIDADOR_DB_POOL_MAX`;
 *  - el usuario de esa cadena hereda de `rol_validador`, que NO ve el esquema `gestion`.
 * Nunca se lee la cadena de gestion. Para separar las bases algún día basta con cambiar esta variable.
 */
export type Db = PgDatabase<PgQueryResultHKT, typeof esquema>;
/** Lo que reciben las funciones de datos: la base o una transacción (misma interfaz de consultas). */
export type Ejecutor = Pick<Db, "select" | "insert" | "update" | "delete" | "execute">;

export interface ConfigConexion { readonly url: string; readonly max: number }

export function leerConfigConexion(env: Record<string, string | undefined> = process.env): ConfigConexion {
  const url = env.VALIDADOR_DATABASE_URL;
  if (!url) throw new Error("Falta VALIDADOR_DATABASE_URL (ver .env.example)");
  const max = Number(env.VALIDADOR_DB_POOL_MAX ?? 10);
  if (!Number.isInteger(max) || max < 1 || max > 50) throw new Error("VALIDADOR_DB_POOL_MAX debe ser un entero entre 1 y 50");
  return { url, max };
}

/**
 * Pool de postgres-js contra el pooler de Neon (PgBouncer en modo transacción):
 * sin sentencias preparadas, con tiempos de espera acotados.
 */
export function crearDb(config: ConfigConexion): { db: Db; cerrar: () => Promise<void> } {
  const cliente = postgres(config.url, {
    max: config.max,
    prepare: false,
    idle_timeout: 20,
    connect_timeout: 10,
    connection: { application_name: "plataforma-validador" },
  });
  return { db: drizzle(cliente, { schema: esquema }) as unknown as Db, cerrar: () => cliente.end({ timeout: 5 }) };
}
