// Alta por consola. En producción usa ADMIN_CLAVE o --clave-stdin; nunca imprime la contraseña.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { cargarEntornoLocal, claveDesdeEntrada } from "./runtime-produccion.ts";
import { join } from "node:path";
import { crearDb, leerConfigConexion } from "../gestion/src/datos/conexion.ts";
import { leerConfig } from "../gestion/src/config/index.ts";
import { crearAdministrador } from "../gestion/src/casos-uso/index.ts";
import { generadorSeguro } from "../gestion/src/seguridad/aleatorio.ts";

cargarEntornoLocal(join(import.meta.dirname, "..", "gestion", ".env.local"));
const [usuario, nombre] = process.argv.slice(2);
if (!usuario || !nombre) { console.error('Uso: pnpm run admin:crear <usuario> "<Nombre>"'); process.exit(1); }
const porStdin = process.argv.includes("--clave-stdin");
if (porStdin && process.stdin.isTTY) throw new Error("Usa una entrada privada por tubería para --clave-stdin");
if (!porStdin && !process.env.ADMIN_CLAVE && process.env.NODE_ENV === "production") {
  throw new Error("En producción se requiere --clave-stdin o ADMIN_CLAVE");
}
const clave = porStdin ? claveDesdeEntrada(readFileSync(0, "utf8")) : process.env.ADMIN_CLAVE ?? randomBytes(12).toString("base64url");
if (clave.length < 10) { console.error("La contraseña debe tener al menos 10 caracteres"); process.exit(1); }

const { db, cerrar } = crearDb(leerConfigConexion());
try {
  const a = await crearAdministrador({ db, config: leerConfig(), reloj: () => new Date(), gen: generadorSeguro }, { usuario, nombre, clave });
  console.log(`Administrador creado: ${a.usuario} (${a.id})`);
  if (!porStdin && !process.env.ADMIN_CLAVE) console.log(`Contraseña (se muestra solo ahora): ${clave}`);
} finally {
  await cerrar();
}
