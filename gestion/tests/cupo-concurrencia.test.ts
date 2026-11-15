import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { count, eq } from "drizzle-orm";
import {
  crearBasePglite, crearBasePostgres, URL_POSTGRES_PRUEBA, type BasePrueba,
} from "../../herramientas/base-prueba.ts";
import type { Db } from "../src/datos/conexion.ts";
import * as esquema from "../src/datos/esquema.ts";
import { asignaciones, concesiones, productos, vendedores } from "../src/datos/esquema.ts";
import { reservarEmision } from "../src/datos/emision.ts";

const AHORA = new Date("2026-11-15T12:00:00Z");

// PGlite siempre; Postgres REAL (conexiones simultáneas de verdad) cuando hay TEST_DATABASE_URL.
const motores = [
  { nombre: "pglite", crear: () => crearBasePglite(), activo: true },
  { nombre: "postgres", crear: () => crearBasePostgres(URL_POSTGRES_PRUEBA!), activo: Boolean(URL_POSTGRES_PRUEBA) },
] as const;

describe.each(motores)("emisión concurrente sobre cupo [$nombre]", ({ crear, activo }) => {
  let base: BasePrueba;
  let db: Db;
  beforeAll(async () => {
    if (!activo) return;
    base = await crear();
    db = base.drizzle(esquema, { max: 25 }) as Db;
  });
  afterAll(async () => { if (activo) await base.cerrar(); });

  async function preparar(cupoTotal: number, extra: Partial<typeof asignaciones.$inferInsert> = {}) {
    const n = Math.random().toString(36).slice(2, 8);
    const [p] = await db.insert(productos).values({ slug: `p-${n}`, nombre: "P", tipo: "html", modoValidacion: "jwt", origen: "https://x.test" }).returning();
    const [v] = await db.insert(vendedores).values({ usuario: `v-${n}`, nombre: "V", hashClave: "h" }).returning();
    const [a] = await db.insert(asignaciones).values({ productoId: p!.id, vendedorId: v!.id, cupoTotal, otorgadaPor: "adm", ...extra }).returning();
    return a!;
  }
  const cuenta = async (asignacionId: string) => {
    const [r] = await db.select({ n: count() }).from(concesiones).where(eq(concesiones.asignacionId, asignacionId));
    return r!.n;
  };
  const cupoUsado = async (id: string) => {
    const [a] = await db.select().from(asignaciones).where(eq(asignaciones.id, id));
    return a!.cupoUsado;
  };

  test.runIf(activo)("100 emisiones simultáneas sobre un cupo de 10 producen exactamente 10 concesiones", async () => {
    const a = await preparar(10);
    const resultados = await Promise.all(
      Array.from({ length: 100 }, () => reservarEmision(db, { asignacionId: a.id, emitidaPor: a.vendedorId, vence: null }, AHORA)),
    );
    const exitosas = resultados.filter((r) => r.ok);
    const rechazos = resultados.filter((r) => !r.ok);
    expect(exitosas).toHaveLength(10);
    expect(rechazos).toHaveLength(90);
    expect(rechazos.every((r) => !r.ok && r.error === "CUPO_AGOTADO")).toBe(true);
    expect(await cuenta(a.id)).toBe(10);
    expect(await cupoUsado(a.id)).toBe(10);
  });

  test.runIf(activo)("repetido varias veces: el cupo nunca se sobrepasa", async () => {
    for (let i = 0; i < 5; i++) {
      const a = await preparar(7);
      await Promise.all(Array.from({ length: 40 }, () => reservarEmision(db, { asignacionId: a.id, emitidaPor: a.vendedorId, vence: null }, AHORA)));
      expect(await cuenta(a.id)).toBe(7);
      expect(await cupoUsado(a.id)).toBe(7);
    }
  });

  test.runIf(activo)("las asignaciones no se interfieren: cada una respeta su propio cupo", async () => {
    const [a, b] = [await preparar(3), await preparar(5)];
    await Promise.all([a, b].flatMap((x) => Array.from({ length: 20 }, () => reservarEmision(db, { asignacionId: x.id, emitidaPor: x.vendedorId, vence: null }, AHORA))));
    expect(await cuenta(a.id)).toBe(3);
    expect(await cuenta(b.id)).toBe(5);
  });

  test.runIf(activo)("asignación suspendida, retirada o vencida: nada se emite ni se consume", async () => {
    const casos = [
      ["SUSPENDIDA", { estado: "SUSPENDIDA" as const }, "ASIGNACION_NO_ACTIVA"],
      ["RETIRADA", { estado: "RETIRADA" as const }, "ASIGNACION_NO_ACTIVA"],
      ["vencida", { vence: new Date("2026-11-01T00:00:00Z") }, "ASIGNACION_VENCIDA"],
    ] as const;
    for (const [, extra, error] of casos) {
      const a = await preparar(5, extra);
      const rs = await Promise.all(Array.from({ length: 10 }, () => reservarEmision(db, { asignacionId: a.id, emitidaPor: a.vendedorId, vence: null }, AHORA)));
      expect(rs.every((r) => !r.ok && r.error === error)).toBe(true);
      expect(await cuenta(a.id)).toBe(0);
      expect(await cupoUsado(a.id)).toBe(0);
    }
  });

  test.runIf(activo)("asignación inexistente: NO_EXISTE", async () => {
    const r = await reservarEmision(db, { asignacionId: "00000000-0000-4000-8000-000000000000", emitidaPor: "x", vence: null }, AHORA);
    expect(r).toEqual({ ok: false, error: "NO_EXISTE" });
  });

  test.runIf(activo)("si falla la inserción de la concesión, el cupo NO queda consumido (misma transacción)", async () => {
    const a = await preparar(5);
    // emitidaPor nulo viola NOT NULL en la inserción, DESPUÉS de haber consumido el cupo
    await expect(reservarEmision(db, { asignacionId: a.id, emitidaPor: null as unknown as string, vence: null }, AHORA)).rejects.toThrow();
    expect(await cupoUsado(a.id)).toBe(0);
    expect(await cuenta(a.id)).toBe(0);
  });
});
