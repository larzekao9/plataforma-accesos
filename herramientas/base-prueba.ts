import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { ARCHIVOS_MIGRACION, leerMigracion } from "./migraciones.ts";

/**
 * Bases de prueba con las migraciones SQL reales (la referencia). Dos motores:
 *  - PGlite (Postgres en WebAssembly): siempre disponible, pero atiende de a una consulta;
 *  - Postgres real (si hay TEST_DATABASE_URL): conexiones simultáneas de verdad. Crea una base temporal y la borra.
 * Solo para pruebas y scripts: el código de los servicios no importa esta carpeta (lo vigila un guardián).
 */
export interface BasePrueba {
  readonly motor: "pglite" | "postgres";
  /** Conexión sin tipado (para SQL de verificación). */
  exec(sql: string): Promise<void>;
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Drizzle contra esta base. `max` solo aplica a Postgres real. */
  drizzle<S extends Record<string, unknown>>(esquema: S, opciones?: { max?: number }): unknown;
  cerrar(): Promise<void>;
}

export async function crearBasePglite(): Promise<BasePrueba> {
  const pg = new PGlite();
  for (const f of ARCHIVOS_MIGRACION) await pg.exec(leerMigracion(f));
  return {
    motor: "pglite",
    exec: async (sql) => { await pg.exec(sql); },
    query: async <T>(sql: string, params?: unknown[]) => (await pg.query(sql, params)).rows as T[],
    drizzle: (esquema) => drizzlePglite(pg, { schema: esquema }),
    cerrar: () => pg.close(),
  };
}

/** Variable que activa las pruebas con Postgres real: administrador del servidor de pruebas (NO producción). */
export const URL_POSTGRES_PRUEBA = process.env.TEST_DATABASE_URL;

export async function crearBasePostgres(urlAdmin: string): Promise<BasePrueba> {
  const nombre = `pa_test_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const admin = postgres(urlAdmin, { max: 1, prepare: false });
  await admin.unsafe(`CREATE DATABASE ${nombre}`);
  const url = new URL(urlAdmin);
  url.pathname = `/${nombre}`;
  const cliente = postgres(url.toString(), { max: 4, prepare: false });
  // Los roles son del servidor, no de la base: se crean solo si faltan (0000_roles.sql falla si existen).
  const existentes = await cliente`SELECT rolname FROM pg_roles WHERE rolname IN ('rol_gestion','rol_validador')`;
  for (const f of ARCHIVOS_MIGRACION) {
    if (f.endsWith("0000_roles.sql") && existentes.length === 2) continue;
    await cliente.unsafe(leerMigracion(f));
  }
  const abiertos: Array<ReturnType<typeof postgres>> = [];
  return {
    motor: "postgres",
    exec: async (sql) => { await cliente.unsafe(sql); },
    query: async <T>(sql: string, params?: unknown[]) => (await cliente.unsafe(sql, params as never[])) as unknown as T[],
    drizzle: (esquema, opciones) => {
      const c = postgres(url.toString(), { max: opciones?.max ?? 20, prepare: false });
      abiertos.push(c);
      return drizzlePostgres(c, { schema: esquema });
    },
    cerrar: async () => {
      for (const c of abiertos) await c.end({ timeout: 5 });
      await cliente.end({ timeout: 5 });
      await admin.unsafe(`DROP DATABASE IF EXISTS ${nombre} WITH (FORCE)`);
      await admin.end({ timeout: 5 });
    },
  };
}
