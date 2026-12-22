import { crearBasePglite, crearBasePostgres, type BasePrueba } from "../../herramientas/base-prueba.ts";
import type { Deps } from "../src/casos-uso/index.ts";
import { crearAdministrador, crearProducto, crearVendedor, asignarProducto } from "../src/casos-uso/index.ts";
import type { Db } from "../src/datos/conexion.ts";
import * as esquema from "../src/datos/esquema.ts";
import type { Actor } from "../src/dominio/index.ts";
import type { Generador } from "../src/seguridad/aleatorio.ts";

export const CONFIG_PRUEBA = {
  claveDatos: Buffer.alloc(32, 1), claveIndice: Buffer.alloc(32, 2),
  sesionSecreto: "s".repeat(40), eventosSecreto: "e".repeat(40), pinSecreto: "p".repeat(40),
  validadorUrl: "https://acceso.test",
} as const;

/** Generador determinista: tokens y PIN predecibles para poder comprobar que NO se filtran. */
export function generadorDePrueba(): Generador {
  let n = 0;
  return {
    token: () => Buffer.from(`token-secreto-${++n}`.padEnd(32, "x")).toString("base64url"),
    pin: () => String(100_000 + n).padStart(6, "0"),
    apiKey: () => `pak_${Buffer.from(`apikey-secreta-${++n}`.padEnd(32, "k")).toString("base64url")}`.slice(0, 47),
    uuid: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
    sufijo: () => `s${++n}`,
  };
}

export interface Entorno {
  base: BasePrueba; db: Db; d: Deps; admin: Actor;
  /** Reloj mutable. */
  reloj: { ahora: Date };
  cerrar(): Promise<void>;
}

/** Con `urlPostgres` usa un Postgres real (conexiones simultáneas de verdad) en vez de PGlite. */
export async function crearEntorno(urlPostgres?: string): Promise<Entorno> {
  const base = urlPostgres ? await crearBasePostgres(urlPostgres) : await crearBasePglite();
  const db = base.drizzle(esquema) as Db;
  const reloj = { ahora: new Date("2026-11-15T12:00:00Z") };
  const d: Deps = { db, config: CONFIG_PRUEBA, reloj: () => reloj.ahora, gen: generadorDePrueba(), costoClave: 2 ** 14 };
  const a = await crearAdministrador(d, { usuario: "admin", nombre: "Admin", clave: "clave-admin-123" });
  return { base, db, d, admin: { id: a.id, rol: "administrador" }, reloj, cerrar: () => base.cerrar() };
}

let contador = 0;
/** Producto + vendedor + asignación activa lista para emitir. */
export async function escenario(e: Entorno, cupo = 3, producto: Partial<Parameters<typeof crearProducto>[2]> = {}) {
  const n = ++contador;
  const p = await crearProducto(e.d, e.admin, { slug: `prod-${n}`, nombre: `Prod ${n}`, tipo: "html", origen: "https://prod.test", ...producto });
  const v = await crearVendedor(e.d, e.admin, { usuario: `vend${n}`, nombre: `Vend ${n}`, clave: "clave-vendedor-123" });
  const a = await asignarProducto(e.d, e.admin, { producto_id: p.id, vendedor_id: v.id, cupo_total: cupo });
  const vendedor: Actor = { id: v.id, rol: "vendedor" };
  return { p, v, a, vendedor };
}

export const tokenDe = (enlace: string): string => enlace.split("/a/")[1]!;
