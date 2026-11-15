import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { count, eq } from "drizzle-orm";
import { crearBasePglite, crearBasePostgres, URL_POSTGRES_PRUEBA, type BasePrueba } from "../../herramientas/base-prueba.ts";
import { verificarCadena } from "../src/auditoria/cadena.ts";
import { asignarProducto, crearAdministrador, crearProducto, crearVendedor, emitirConcesion, type Deps } from "../src/casos-uso/index.ts";
import type { Db } from "../src/datos/conexion.ts";
import * as esquema from "../src/datos/esquema.ts";
import { asignaciones, auditoria, concesiones, outbox } from "../src/datos/esquema.ts";
import { procesarOutbox } from "../src/publicador/worker.ts";
import { generadorSeguro } from "../src/seguridad/aleatorio.ts";
import { CONFIG_PRUEBA } from "./ayudas.ts";

// La emisión COMPLETA (permisos, cupo, concesión, outbox, auditoría) bajo concurrencia real.
const motores = [
  { nombre: "pglite", crear: () => crearBasePglite(), activo: true },
  { nombre: "postgres", crear: () => crearBasePostgres(URL_POSTGRES_PRUEBA!), activo: Boolean(URL_POSTGRES_PRUEBA) },
] as const;

describe.each(motores)("emisión completa concurrente [$nombre]", ({ crear, activo }) => {
  let base: BasePrueba;
  let d: Deps;
  beforeAll(async () => {
    if (!activo) return;
    base = await crear();
    d = { db: base.drizzle(esquema, { max: 25 }) as Db, config: CONFIG_PRUEBA, reloj: () => new Date("2026-11-15T12:00:00Z"), gen: generadorSeguro, costoClave: 2 ** 14 };
  });
  afterAll(async () => { if (activo) await base.cerrar(); });

  test.runIf(activo)("100 emisiones simultáneas sobre un cupo de 10: 10 concesiones, 10 eventos (+1 de la API key del producto), 10 auditorías y la cadena intacta", async () => {
    const adm = await crearAdministrador(d, { usuario: "adm", nombre: "Adm", clave: "clave-admin-123" });
    const admin = { id: adm.id, rol: "administrador" as const };
    const p = await crearProducto(d, admin, { slug: "concurrente", nombre: "Concurrente", tipo: "html", origen: "https://c.test" });
    const v = await crearVendedor(d, admin, { usuario: "vconc", nombre: "Vconc", clave: "clave-vend-123" });
    const a = await asignarProducto(d, admin, { producto_id: p.id, vendedor_id: v.id, cupo_total: 10 });
    const vendedor = { id: v.id, rol: "vendedor" as const };

    const resultados = await Promise.allSettled(Array.from({ length: 100 }, () => emitirConcesion(d, vendedor, { asignacion_id: a.id })));
    const ok = resultados.filter((r) => r.status === "fulfilled");
    const rechazos = resultados.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(ok).toHaveLength(10);
    expect(rechazos).toHaveLength(90);
    expect(rechazos.every((r) => (r.reason as { codigo?: string }).codigo === "cupo_agotado")).toBe(true);

    const n = async (t: typeof concesiones | typeof outbox) => (await d.db.select({ n: count() }).from(t))[0]!.n;
    expect(await n(concesiones)).toBe(10);
    expect(await n(outbox)).toBe(11); // 10 emisiones + el evento de la API key del producto
    expect((await d.db.select().from(asignaciones).where(eq(asignaciones.id, a.id)))[0]!.cupoUsado).toBe(10);
    const emitidas = (await d.db.select({ n: count() }).from(auditoria).where(eq(auditoria.accion, "concesion.emitida")))[0]!.n;
    expect(emitidas).toBe(10);
    expect(await verificarCadena(d.db)).toMatchObject({ ok: true }); // altas concurrentes sin romper la cadena de hashes
  });

  test.runIf(activo)("dos workers del outbox a la vez no entregan el mismo evento dos veces", async () => {
    const entregas: string[] = [];
    const opciones = {
      db: d.db, validadorUrl: "https://acceso.test", eventosSecreto: CONFIG_PRUEBA.eventosSecreto, reloj: d.reloj, azar: () => 0.5, lote: 5,
      enviar: async (_u: string, init: { headers: Record<string, string> }) => {
        entregas.push(init.headers["x-plataforma-idempotencia"]!);
        await new Promise((r) => setTimeout(r, 20));
        return { status: 200 };
      },
    };
    await Promise.all([procesarOutbox(opciones), procesarOutbox(opciones), procesarOutbox(opciones)]);
    await procesarOutbox(opciones);
    await procesarOutbox(opciones);
    expect(entregas).toHaveLength(11);
    expect(new Set(entregas).size).toBe(11); // ninguno repetido
    expect((await d.db.select({ n: count() }).from(outbox).where(eq(outbox.intentos, 1)))[0]!.n).toBe(11);
  });
});
