// Base de DESARROLLO local (Postgres de Homebrew): crea el clúster en .data/pg, la base "plataforma", aplica las
// migraciones, crea los usuarios gestion_app / validador_app (que heredan de rol_gestion / rol_validador) con
// contraseñas aleatorias y escribe las cadenas de conexión en gestion/.env.local y validador/.env.local (ignorados por git).
// Uso: node scripts/db-local.mjs [iniciar|detener|estado]   (por defecto: iniciar)
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const RAIZ = join(import.meta.dirname, "..");
const DATOS = join(RAIZ, ".data", "pg");
const PUERTO = 54330;
const SOCKET = "/tmp/pa-pg"; // ruta corta: el límite de los sockets Unix es ~100 caracteres
const ENTORNO = { ...process.env, LC_ALL: "C", LANG: "C" };
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { env: ENTORNO, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", ...opts });
const psql = (db, sql) => sh("psql", ["-h", "127.0.0.1", "-p", String(PUERTO), "-U", "postgres", "-d", db, "-v", "ON_ERROR_STOP=1", "-tAc", sql]);
const psqlArchivo = (db, ruta) => sh("psql", ["-h", "127.0.0.1", "-p", String(PUERTO), "-U", "postgres", "-d", db, "-v", "ON_ERROR_STOP=1", "-q", "-f", ruta]);
const corriendo = () => spawnSync("pg_isready", ["-h", "127.0.0.1", "-p", String(PUERTO)], { env: ENTORNO }).status === 0;

const accion = process.argv[2] ?? "iniciar";
if (accion === "estado") { console.log(corriendo() ? "corriendo" : "detenido"); process.exit(0); }
if (accion === "detener") { if (existsSync(DATOS)) sh("pg_ctl", ["-D", DATOS, "-m", "fast", "stop"]); console.log("detenido"); process.exit(0); }

mkdirSync(SOCKET, { recursive: true });
if (!existsSync(join(DATOS, "PG_VERSION"))) {
  mkdirSync(DATOS, { recursive: true });
  sh("initdb", ["-D", DATOS, "-U", "postgres", "--auth=trust", "--locale=C", "-E", "UTF8"]);
}
if (!corriendo()) {
  sh("pg_ctl", ["-D", DATOS, "-w", "-l", join(RAIZ, ".data", "pg.log"), "-o", `-p ${PUERTO} -c listen_addresses=127.0.0.1 -k ${SOCKET}`, "start"]);
}

if (psql("postgres", "SELECT 1 FROM pg_database WHERE datname='plataforma'").trim() !== "1") psql("postgres", "CREATE DATABASE plataforma");
// Registro de migraciones aplicadas (solo desarrollo local): permite añadir migraciones nuevas a una base ya creada.
const MIGRACIONES = ["gestion/migraciones/0000_roles.sql", "gestion/migraciones/0001_gestion.sql", "gestion/migraciones/0002_staff_e_idempotencia.sql", "gestion/migraciones/0003_producto_pin.sql", "gestion/migraciones/0004_limites_ritmo.sql", "gestion/migraciones/0005_ventas.sql", "gestion/migraciones/0006_en_vivo.sql",
  "validador/migraciones/0001_validacion.sql", "validador/migraciones/0002_validador_fase3.sql", "validador/migraciones/0003_limites_ritmo.sql", "gestion/migraciones/9999_grants.sql"];
psql("plataforma", "CREATE TABLE IF NOT EXISTS public._migraciones_locales (nombre text PRIMARY KEY)");
const hayEsquema = psql("plataforma", "SELECT 1 FROM information_schema.schemata WHERE schema_name='gestion'").trim() === "1";
const sinRegistro = psql("plataforma", "SELECT count(*) FROM public._migraciones_locales").trim() === "0";
if (hayEsquema && sinRegistro) {
  // Base creada antes de este registro: ya tenía las migraciones de la fase 2.
  for (const f of MIGRACIONES.filter((m) => !m.includes("0003_") && !m.includes("0004_") && !m.includes("validador/migraciones/0002") && !m.includes("9999"))) psql("plataforma", `INSERT INTO public._migraciones_locales VALUES ('${f}')`);
}
for (const f of MIGRACIONES) {
  if (psql("plataforma", `SELECT 1 FROM public._migraciones_locales WHERE nombre='${f}'`).trim() === "1") continue;
  // 9999_grants se vuelve a ejecutar tras cada migración nueva (otorga permisos sobre las tablas recién creadas)
  try { psqlArchivo("plataforma", join(RAIZ, f)); } catch (e) {
    if (!String(e.stderr).includes("already exists")) throw e; // los roles son del clúster
  }
  psql("plataforma", `INSERT INTO public._migraciones_locales VALUES ('${f}') ON CONFLICT DO NOTHING`);
  console.log("migración aplicada:", f);
}
// Los grants del último archivo deben cubrir tablas/columnas nuevas: se reaplican siempre (son idempotentes).
psqlArchivo("plataforma", join(RAIZ, "gestion/migraciones/9999_grants.sql"));

function actualizarEnv(ruta, clave, valor) {
  const lineas = existsSync(ruta) ? readFileSync(ruta, "utf8").split("\n").filter(Boolean) : [];
  const i = lineas.findIndex((l) => l.startsWith(clave + "="));
  if (i >= 0) lineas[i] = `${clave}=${valor}`; else lineas.push(`${clave}=${valor}`);
  writeFileSync(ruta, lineas.join("\n") + "\n", { mode: 0o600 });
}
for (const [usuario, rol, carpeta, variable] of [
  ["gestion_app", "rol_gestion", "gestion", "GESTION_DATABASE_URL"],
  ["validador_app", "rol_validador", "validador", "VALIDADOR_DATABASE_URL"],
]) {
  const clave = randomBytes(18).toString("base64url");
  const existe = psql("postgres", `SELECT 1 FROM pg_roles WHERE rolname='${usuario}'`).trim() === "1";
  psql("postgres", existe ? `ALTER ROLE ${usuario} PASSWORD '${clave}'` : `CREATE ROLE ${usuario} LOGIN PASSWORD '${clave}' IN ROLE ${rol}`);
  psql("postgres", `GRANT CONNECT ON DATABASE plataforma TO ${usuario}`);
  actualizarEnv(join(RAIZ, carpeta, ".env.local"), variable, `postgres://${usuario}:${clave}@127.0.0.1:${PUERTO}/plataforma`);
}
console.log(`Postgres local en 127.0.0.1:${PUERTO} (base "plataforma"). Cadenas de conexión escritas en gestion/.env.local y validador/.env.local`);
