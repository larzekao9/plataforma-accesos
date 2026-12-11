import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { crearLimitador, ErrorLimitadorNoDisponible } from "@plataforma/contratos";
import { crearBasePglite, type BasePrueba } from "../herramientas/base-prueba.ts";
import type { Db as DbGestion } from "../gestion/src/datos/conexion.ts";
import * as esquemaGestion from "../gestion/src/datos/esquema.ts";
import { crearLimitadorGestion } from "../gestion/src/web/limitador.ts";

const SECRETO = "s".repeat(40);
const REGLA = { max: 2, ventanaSegundos: 60 } as const;
let base: BasePrueba;
let db: DbGestion;

beforeAll(async () => {
  base = await crearBasePglite();
  db = base.drizzle(esquemaGestion) as DbGestion;
});
afterAll(async () => { await base.cerrar(); });

describe("limitador distribuido", () => {
  test("dos instancias comparten el mismo contador atómico en PostgreSQL", async () => {
    const instanciaA = crearLimitadorGestion(db, SECRETO);
    const instanciaB = crearLimitadorGestion(db, SECRETO);

    expect(await instanciaA.consumir("portal:203.0.113.10", REGLA)).toBe(0);
    expect(await instanciaB.consumir("portal:203.0.113.10", REGLA)).toBe(0);
    expect(await instanciaA.consumir("portal:203.0.113.10", REGLA)).toBeGreaterThan(0);
    // Otra IP no comparte el contador.
    expect(await instanciaB.consumir("portal:203.0.113.11", REGLA)).toBe(0);
  });

  test("no almacena la IP original y purga entradas expiradas por lotes", async () => {
    await base.exec(`
      INSERT INTO gestion.limites_ritmo (clave_hash, ventana_inicio, contador, expira_en)
      VALUES ('caducada', now() - interval '10 minutes', 1, now() - interval '1 minute')
    `);
    const instancia = crearLimitadorGestion(db, SECRETO);
    await instancia.consumir("portal:203.0.113.12", REGLA);
    const filas = await base.query<{ clave_hash: string }>(
      "SELECT clave_hash FROM gestion.limites_ritmo ORDER BY clave_hash",
    );
    expect(filas.some((f) => f.clave_hash === "caducada")).toBe(false);
    expect(filas.some((f) => f.clave_hash === "portal:203.0.113.12")).toBe(false);
  });

  test("si PostgreSQL falla, el contrato devuelve error de indisponibilidad (fail-closed)", async () => {
    const instancia = crearLimitador(async () => { throw new Error("DB desconectada"); }, SECRETO);
    await expect(instancia.consumir("portal:203.0.113.13", REGLA))
      .rejects.toBeInstanceOf(ErrorLimitadorNoDisponible);
  });
});
