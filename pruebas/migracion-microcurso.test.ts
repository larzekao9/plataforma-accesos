import { createHash, createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { eq } from "drizzle-orm";
import { crearLogger, crearMetricas } from "@plataforma/contratos";
import { crearBasePglite, type BasePrueba } from "../herramientas/base-prueba.ts";
import { verificarCadena } from "../gestion/src/auditoria/cadena.ts";
import * as gestionCU from "../gestion/src/casos-uso/index.ts";
import type { AccesoOrigen, PersonalOrigen } from "../gestion/src/casos-uso/index.ts";
import type { Db as DbG } from "../gestion/src/datos/conexion.ts";
import * as esqG from "../gestion/src/datos/esquema.ts";
import { procesarOutbox } from "../gestion/src/publicador/worker.ts";
import { generadorSeguro } from "../gestion/src/seguridad/aleatorio.ts";
import { hashClave } from "../gestion/src/seguridad/clave.ts";
import { crearRutas } from "../gestion/src/web/rutas.ts";
import type { Db as DbV } from "../validador/src/datos/conexion.ts";
import * as esqV from "../validador/src/datos/esquema.ts";
import { crearApp } from "../validador/src/web/app.ts";

// Esquemas de microcurso (src/lib/auth/secretos.ts): token = SHA-256; PIN = HMAC-SHA-256(CLAVE_SERVIDOR, id + ":" + pin).
const CLAVE_SERVIDOR_MICROCURSO = "clave-servidor-de-microcurso-0123456789";
const hashTokenMc = (t: string) => createHash("sha256").update(t).digest("hex");
const hashPinMc = (id: string, pin: string) => createHmac("sha256", CLAVE_SERVIDOR_MICROCURSO).update(`${id}:${pin}`).digest("hex");

const EVENTOS = "e".repeat(40);
const reloj = { ahora: new Date("2026-11-15T12:00:00Z") };
let baseG: BasePrueba, baseV: BasePrueba;
let g: gestionCU.Deps;
let app: ReturnType<typeof crearApp>;

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ADMIN = uuid(1), VEND = uuid(2), VEND_BAJA = uuid(3);
// Accesos del origen con su token y PIN reales (microcurso solo guarda los hashes)
const crudos = [
  { n: 10, estado: "ACTIVADO", autor: VEND }, { n: 11, estado: "EN_CURSO", autor: VEND }, { n: 12, estado: "REVOCADO", autor: VEND },
  { n: 13, estado: "EXPIRADO", autor: VEND }, { n: 14, estado: "CREADO", autor: ADMIN }, { n: 15, estado: "APROBADO", autor: null },
].map((c) => ({ ...c, id: uuid(c.n), token: Buffer.from(`token-microcurso-${c.n}`.padEnd(32, "x")).toString("base64url"), pin: String(100000 + c.n) }));

let personal: PersonalOrigen[];
let accesos: AccesoOrigen[];

beforeAll(async () => {
  baseG = await crearBasePglite(); baseV = await crearBasePglite();
  g = {
    db: baseG.drizzle(esqG) as DbG, reloj: () => reloj.ahora, gen: generadorSeguro, costoClave: 2 ** 14,
    // La clave del PIN de la plataforma ES la de microcurso: así los hashes copiados siguen valiendo.
    config: { claveDatos: Buffer.alloc(32, 1), claveIndice: Buffer.alloc(32, 2), sesionSecreto: "s".repeat(40), eventosSecreto: EVENTOS, pinSecreto: CLAVE_SERVIDOR_MICROCURSO, validadorUrl: "https://acceso.test" },
  };
  const rutas = crearRutas(() => ({ deps: g, log: crearLogger({}, () => undefined), limitador: { consumir: async () => 0 }, cronSecreto: null, cookieSegura: false, metricas: crearMetricas("gestion") }));
  const v: import("../validador/src/casos-uso/index.ts").Deps = {
    db: baseV.drizzle(esqV) as DbV, reloj: () => reloj.ahora,
    config: { claveMaestra: Buffer.alloc(32, 5), pinSecreto: CLAVE_SERVIDOR_MICROCURSO, eventosSecreto: EVENTOS, issuer: "https://acceso.test", gestionUrl: "https://gestion.test" },
    enviar: async (url, init) => ({ status: (await rutas.activacion(new Request(url, { method: "POST", headers: init.headers, body: init.body }))).status }),
  };
  app = crearApp(() => ({ deps: v, log: crearLogger({}, () => undefined), limitador: { consumir: async () => 0 }, metricas: crearMetricas("validador"), metricasToken: null }));

  const clave = await hashClave("Clave-de-microcurso-1", 2 ** 14);
  personal = [
    { id: ADMIN, email: "admin@mc.test", nombre: "Admin MC", rol: "administrador", hashClave: clave, activo: true },
    { id: VEND, email: "vendedor@mc.test", nombre: "Vendedor MC", rol: "vendedor", hashClave: clave, activo: true },
    { id: VEND_BAJA, email: "baja@mc.test", nombre: "Vendedor de baja", rol: "vendedor", hashClave: clave, activo: false },
  ];
  accesos = [
    ...crudos.map((c) => ({ id: c.id, estado: c.estado, hashToken: hashTokenMc(c.token), hashPin: hashPinMc(c.id, c.pin), creadoPor: c.autor, creadoEn: new Date("2026-10-01T00:00:00Z") })),
    { id: uuid(20), estado: "CREADO", hashToken: null, hashPin: null, creadoPor: VEND, creadoEn: new Date() },
    { id: uuid(21), estado: "CREADO", hashToken: "no-es-hex", hashPin: "tampoco", creadoPor: VEND, creadoEn: new Date() },
  ];
  // El administrador de la plataforma registra el producto ANTES de migrar
  const a = await gestionCU.crearAdministrador(g, { usuario: "root", nombre: "Root", clave: "clave-root-123456" });
  await gestionCU.crearProducto(g, { id: a.id, rol: "administrador" }, { slug: "microcurso", nombre: "Microcurso", tipo: "curso", origen: "https://microcurso.test/acceso/callback" });
});
afterAll(async () => { await baseG.cerrar(); await baseV.cerrar(); });

const entregar = async () => { for (let i = 0; i < 4; i++) await procesarOutbox({
  db: g.db, validadorUrl: "https://acceso.test", eventosSecreto: EVENTOS, reloj: g.reloj, azar: () => 0.9999999, lote: 100,
  enviar: async (url, init) => ({ status: (await app.request(new URL(url).pathname, { method: "POST", headers: init.headers, body: init.body })).status }),
}); };
const portal = (token: string, pin: string, ip: string) => app.request(`/a/${token}`, { method: "POST", body: new URLSearchParams({ pin }), headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": ip } });

describe("migración desde microcurso", () => {
  test("importa personal y accesos; omite los que no tienen enlace/PIN válido y lo informa", async () => {
    const r = await gestionCU.importarDesdeMicrocurso(g, { personal, accesos, productoSlug: "microcurso" });
    expect(r).toMatchObject({ administradores: 1, vendedores: 2, concesiones: 6, revocadas: 1, yaExistian: 0 });
    expect(r.omitidos).toEqual([{ id: uuid(20), motivo: "sin_enlace_o_pin" }, { id: uuid(21), motivo: "hash_con_formato_distinto" }]);
    expect(r.asignaciones).toBe(2); // el vendedor activo + el técnico "migracion" (accesos hechos por el administrador o sin autor)
  });

  test("conteo: lo importado coincide con lo importable del origen (cero accesos perdidos)", async () => {
    const importables = accesos.filter((a) => a.hashToken && a.hashPin && /^[0-9a-f]{64}$/.test(a.hashToken)).length;
    expect(await g.db.select().from(esqG.concesiones)).toHaveLength(importables);
    const [asigV] = await g.db.select().from(esqG.asignaciones).where(eq(esqG.asignaciones.vendedorId, VEND));
    expect(asigV).toMatchObject({ cupoTotal: 4, cupoUsado: 4, estado: "ACTIVA" }); // 4 accesos suyos; el administrador amplía el cupo a mano
    const [huerfano] = await g.db.select().from(esqG.vendedores).where(eq(esqG.vendedores.usuario, "migracion"));
    expect(huerfano!.estado).toBe("SUSPENDIDO");
  });

  test("tras entregar al validador, CADA cliente entra con su enlace y su PIN de siempre (nadie cambia nada); el revocado no", async () => {
    await entregar();
    let ip = 0;
    for (const c of crudos) {
      const ok = await portal(c.token, c.pin, `10.9.0.${++ip}`);
      if (c.estado === "REVOCADO") { expect(ok.status, c.estado).toBe(403); expect(await ok.text()).toContain("revocado"); continue; }
      expect(ok.status, `${c.estado} con su PIN original`).toBe(200);
      expect(await ok.text()).toContain('action="https://microcurso.test/acceso/callback"');
      expect((await portal(c.token, "000000", `10.9.1.${ip}`)).status, `${c.estado} con PIN malo`).toBe(401);
    }
  });

  test("las concesiones quedan ACTIVA (el validador confirmó) y la revocada REVOCADA", async () => {
    const e = Object.fromEntries((await g.db.select().from(esqG.concesiones)).map((c) => [c.id, c.estado]));
    expect(e[uuid(10)]).toBe("ACTIVA");
    expect(e[uuid(13)]).toBe("ACTIVA"); // EXPIRADO en microcurso: su plazo local lo sigue aplicando microcurso
    expect(e[uuid(12)]).toBe("REVOCADA");
  });

  test("el personal entra con su contraseña de siempre (el hash scrypt se copió tal cual); el de baja y el técnico no", async () => {
    expect((await gestionCU.iniciarSesion(g, { usuario: "vendedor@mc.test", clave: "Clave-de-microcurso-1" })).actor).toEqual({ id: VEND, rol: "vendedor" });
    expect((await gestionCU.iniciarSesion(g, { usuario: "admin@mc.test", clave: "Clave-de-microcurso-1" })).actor).toEqual({ id: ADMIN, rol: "administrador" });
    await expect(gestionCU.iniciarSesion(g, { usuario: "baja@mc.test", clave: "Clave-de-microcurso-1" })).rejects.toMatchObject({ codigo: "credenciales" });
    await expect(gestionCU.iniciarSesion(g, { usuario: "migracion", clave: "no-inicia-sesion" })).rejects.toMatchObject({ codigo: "credenciales" });
  });

  test("es IDEMPOTENTE: ejecutarla otra vez no duplica nada", async () => {
    const antes = (await g.db.select().from(esqG.concesiones)).length;
    const r = await gestionCU.importarDesdeMicrocurso(g, { personal, accesos, productoSlug: "microcurso" });
    expect(r).toMatchObject({ administradores: 0, vendedores: 0, asignaciones: 0, concesiones: 0, yaExistian: 6 });
    expect((await g.db.select().from(esqG.concesiones)).length).toBe(antes);
    expect(await baseV.query("SELECT count(*)::int AS n FROM validacion.credenciales")).toEqual([{ n: 6 }]);
  });

  test("sin secretos: ni los PIN ni los tokens en claro llegaron a ninguna tabla; la auditoría quedó íntegra", async () => {
    const volcado = JSON.stringify([await g.db.select().from(esqG.outbox), await g.db.select().from(esqG.auditoria), await baseV.query("SELECT * FROM validacion.credenciales")]);
    for (const c of crudos) { expect(volcado).not.toContain(c.token); expect(volcado).not.toContain(`"${c.pin}"`); }
    expect(await verificarCadena(g.db)).toMatchObject({ ok: true });
  });

  test("falla con claridad si el producto no está registrado", async () => {
    await expect(gestionCU.importarDesdeMicrocurso(g, { personal: [], accesos: [], productoSlug: "no-existe" })).rejects.toMatchObject({ codigo: "no_encontrado" });
  });
});
