import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { is } from "drizzle-orm";
import { PgTable as PgTableClase } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { crearBasePglite, type BasePrueba } from "../herramientas/base-prueba.ts";
import * as esquemaGestion from "../gestion/src/datos/esquema.ts";
import * as esquemaValidacion from "../validador/src/datos/esquema.ts";

// Guardián de deriva: las migraciones SQL son la referencia; el esquema Drizzle debe describirlas exactamente.
let base: BasePrueba;
beforeAll(async () => { base = await crearBasePglite(); });
afterAll(async () => { await base.cerrar(); });

const TIPO_PG: Record<string, string> = {
  uuid: "uuid", text: "text", integer: "integer", jsonb: "jsonb", bigserial: "bigint",
  "timestamp with time zone": "timestamp with time zone",
};

const tablasDe = (mod: Record<string, unknown>): PgTable[] => Object.values(mod).filter((v): v is PgTable => is(v, PgTableClase));

describe.each([
  ["gestion", esquemaGestion],
  ["validacion", esquemaValidacion],
])("esquema %s", (nombreEsquema, mod) => {
  const tablas = tablasDe(mod);

  test("Drizzle describe todas las tablas del SQL (ni más ni menos)", async () => {
    const reales = (await base.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = $1 AND table_type = 'BASE TABLE'`, [nombreEsquema],
    )).map((r) => r.table_name).sort();
    expect(tablas.map((t) => getTableConfig(t).name).sort()).toEqual(reales);
  });

  test.each(tablas.map((t) => [getTableConfig(t).name, t] as const))("tabla %s: columnas, tipos, nulabilidad e índices", async (nombre, tabla) => {
    const cfg = getTableConfig(tabla);
    expect(cfg.schema).toBe(nombreEsquema);
    const filas = await base.query<{ column_name: string; data_type: string; is_nullable: string }>(
      `SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2`,
      [nombreEsquema, nombre],
    );
    const reales = new Map(filas.map((f) => [f.column_name, f]));
    expect([...reales.keys()].sort(), "columnas").toEqual(cfg.columns.map((c) => c.name).sort());
    for (const c of cfg.columns) {
      const r = reales.get(c.name)!;
      expect(r.data_type, `${nombre}.${c.name} tipo`).toBe(TIPO_PG[c.getSQLType()] ?? c.getSQLType());
      expect(r.is_nullable === "NO", `${nombre}.${c.name} NOT NULL`).toBe(c.notNull);
    }
    const indices = (await base.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND tablename = $2`, [nombreEsquema, nombre],
    )).map((i) => i.indexname);
    for (const i of cfg.indexes) expect(indices, `índice ${i.config.name}`).toContain(i.config.name);
    for (const c of cfg.checks) {
      const r = await base.query(`SELECT 1 FROM pg_constraint WHERE conname = $1`, [c.name]);
      expect(r.length, `check ${c.name}`).toBe(1);
    }
  });
});
