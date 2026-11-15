// FASE 6 · migración de accesos y vendedores desde microcurso hacia la plataforma. NO modifica ni borra nada en microcurso.
//
//   npm run migrar -- importar  --origen <postgres://…>|--pglite <carpeta .data/pglite> [--producto microcurso] [--simular] [--comprobar-pin <idAcceso>:<pin>]
//   npm run migrar -- verificar --origen <postgres://…>|--pglite <carpeta .data/pglite> [--producto microcurso]
//
// Antes: (1) registra el producto en gestion; (2) pon PIN_HMAC_SECRETO = la CLAVE_SERVIDOR de microcurso en gestion y en validador
// (así los PIN guardados siguen valiendo); (3) tenlos corriendo con sus .env.local. Después de `importar`, el outbox de gestion
// entrega las credenciales al validador (cron o `npm run dev:gestion` + /api/cron/outbox). `verificar` compara hash por hash.
import { cpSync, existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadEnvFile } from "node:process";
import { PGlite } from "@electric-sql/pglite";
import postgres from "postgres";
import { crearDb as crearDbGestion, leerConfigConexion as conexionGestion } from "../gestion/src/datos/conexion.ts";
import { hashPin } from "@plataforma/contratos";
import { leerConfig } from "../gestion/src/config/index.ts";
import { importarDesdeMicrocurso, estadoEnPlataforma, type AccesoOrigen, type PersonalOrigen } from "../gestion/src/casos-uso/index.ts";
import { generadorSeguro } from "../gestion/src/seguridad/aleatorio.ts";

const RAIZ = join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const orden = args[0];
const opc = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const producto = opc("producto") ?? "microcurso";
if (!["importar", "verificar"].includes(orden ?? "") || (!opc("origen") && !opc("pglite"))) {
  console.error("Uso: npm run migrar -- <importar|verificar> (--origen <postgres://…> | --pglite <carpeta>) [--producto microcurso] [--simular]");
  process.exit(1);
}

/** Lee el origen SOLO para lectura. Con PGlite trabaja sobre una COPIA de la carpeta: la base de microcurso no se toca. */
async function leerOrigen(): Promise<{ personal: PersonalOrigen[]; accesos: AccesoOrigen[] }> {
  let q: (sql: string) => Promise<Array<Record<string, unknown>>>;
  let cerrar: () => Promise<void>;
  if (opc("origen")) {
    const c = postgres(opc("origen")!, { max: 1, prepare: false });
    q = async (s) => (await c.unsafe(s)) as unknown as Array<Record<string, unknown>>;
    cerrar = () => c.end();
  } else {
    const dir = opc("pglite")!;
    if (!existsSync(dir)) throw new Error(`No existe ${dir}`);
    const copia = join(mkdtempSync(join(tmpdir(), "mc-origen-")), "pglite");
    cpSync(dir, copia, { recursive: true });
    const pg = new PGlite(copia);
    q = async (s) => (await pg.query(s)).rows as Array<Record<string, unknown>>;
    cerrar = () => pg.close();
  }
  try {
    const personal = (await q("SELECT id, email, nombre, rol, hash_clave, activo FROM personal")).map((r) => ({
      id: String(r.id), email: String(r.email), nombre: String(r.nombre), rol: r.rol as PersonalOrigen["rol"], hashClave: String(r.hash_clave), activo: Boolean(r.activo),
    }));
    const accesos = (await q("SELECT id, estado, hash_token, hash_pin, creado_por, creado_en FROM accesos")).map((r) => ({
      id: String(r.id), estado: String(r.estado), hashToken: (r.hash_token as string | null) ?? null, hashPin: (r.hash_pin as string | null) ?? null,
      creadoPor: (r.creado_por as string | null) ?? null, creadoEn: new Date(r.creado_en as string),
    }));
    return { personal, accesos };
  } finally { await cerrar(); }
}

const origen = await leerOrigen();
const importables = origen.accesos.filter((a) => a.hashToken && a.hashPin);
console.log(`Origen: ${origen.personal.length} personas (${origen.personal.filter((p) => p.rol === "vendedor").length} vendedores), ${origen.accesos.length} accesos (${importables.length} con enlace y PIN).`);

/** Protección contra el error más fácil de cometer: `PIN_HMAC_SECRETO` distinto de la CLAVE_SERVIDOR con que microcurso creó los hashes. */
function comprobarPin(): void {
  const dato = opc("comprobar-pin"); // formato <idAcceso>:<pin>, de un acceso cuyo PIN conozcas
  if (!dato) { console.log("AVISO: sin --comprobar-pin no se puede confirmar que PIN_HMAC_SECRETO coincide con la CLAVE_SERVIDOR de microcurso (si no coincide, NADIE podría entrar con su PIN de siempre)."); return; }
  const [id, pin] = dato.split(":");
  const a = origen.accesos.find((x) => x.id === id);
  if (!a?.hashPin) throw new Error(`--comprobar-pin: el acceso ${id} no existe o no tiene PIN en el origen`);
  loadEnvFile(join(RAIZ, "gestion", ".env.local"));
  if (hashPin(leerConfig().pinSecreto, id!, pin!) !== a.hashPin) {
    throw new Error("PIN_HMAC_SECRETO NO coincide con la CLAVE_SERVIDOR de microcurso: el PIN de prueba no valida contra el hash del origen. No se importó nada.");
  }
  console.log("✔ PIN_HMAC_SECRETO coincide con la CLAVE_SERVIDOR de microcurso (el PIN de prueba valida contra su hash).");
}

if (orden === "importar") {
  if (args.includes("--simular")) {
    const por = new Map<string, number>();
    for (const a of origen.accesos) por.set(estadoEnPlataforma(a.estado), (por.get(estadoEnPlataforma(a.estado)) ?? 0) + 1);
    console.log("SIMULACIÓN (no se escribió nada). Estados en la plataforma:", Object.fromEntries(por));
    process.exit(0);
  }
  comprobarPin();
  loadEnvFile(join(RAIZ, "gestion", ".env.local"));
  const { db, cerrar } = crearDbGestion(conexionGestion());
  try {
    const r = await importarDesdeMicrocurso({ db, config: leerConfig(), reloj: () => new Date(), gen: generadorSeguro }, { ...origen, productoSlug: producto });
    console.log("Importado:", { ...r, omitidos: r.omitidos.length });
    if (r.omitidos.length) console.log("Omitidos (id → motivo):", r.omitidos.map((o) => `${o.id} → ${o.motivo}`).join("\n  "));
    console.log("Siguiente paso: deja correr el outbox de gestion hasta que entregue todo y ejecuta `verificar`.");
  } finally { await cerrar(); }
} else {
  // verificar: compara hash por hash lo que hay en gestion y en el validador con el origen
  loadEnvFile(join(RAIZ, "gestion", ".env.local"));
  const gest = postgres(process.env.GESTION_DATABASE_URL!, { max: 1, prepare: false });
  loadEnvFile(join(RAIZ, "validador", ".env.local"));
  const val = postgres(process.env.VALIDADOR_DATABASE_URL!, { max: 1, prepare: false });
  try {
    const ids = importables.map((a) => a.id);
    const g = (await gest`SELECT id, estado FROM gestion.concesiones WHERE id = ANY(${ids})`) as unknown as Array<{ id: string; estado: string }>;
    const v = (await val`SELECT concesion_id, hash_token, hash_pin, estado FROM validacion.credenciales WHERE concesion_id = ANY(${ids})`) as unknown as Array<{ concesion_id: string; hash_token: string; hash_pin: string; estado: string }>;
    const gPor = new Map(g.map((x) => [x.id, x])), vPor = new Map(v.map((x) => [x.concesion_id, x]));
    const problemas: string[] = [];
    for (const a of importables) {
      const esperado = estadoEnPlataforma(a.estado);
      const gc = gPor.get(a.id), vc = vPor.get(a.id);
      if (!gc) { problemas.push(`${a.id}: falta en gestion`); continue; }
      if (gc.estado !== esperado && !(esperado === "ACTIVA" && gc.estado === "ACTIVANDO")) problemas.push(`${a.id}: estado en gestion ${gc.estado}, esperado ${esperado}`);
      if (!vc) { problemas.push(`${a.id}: falta en el validador (¿el outbox ya entregó todo?)`); continue; }
      if (vc.hash_token !== a.hashToken) problemas.push(`${a.id}: hash del enlace distinto`);
      if (vc.hash_pin !== a.hashPin) problemas.push(`${a.id}: hash del PIN distinto`);
      const vEsperado = esperado === "REVOCADA" ? "REVOCADA" : "ACTIVA";
      if (vc.estado !== vEsperado) problemas.push(`${a.id}: estado en el validador ${vc.estado}, esperado ${vEsperado}`);
    }
    console.log(`Verificación: origen ${importables.length} · gestion ${g.length} · validador ${v.length} · diferencias ${problemas.length}`);
    const muestra = [...importables].sort(() => Math.random() - 0.5).slice(0, 5).map((a) => a.id);
    console.log("Muestra para comprobar a mano con su PIN real (solo ids):", muestra.join(", "));
    if (problemas.length) { console.error(problemas.slice(0, 50).join("\n")); process.exitCode = 1; } else console.log("✔ Cero accesos perdidos: todos coinciden hash por hash.");
  } finally { await gest.end(); await val.end(); }
}
