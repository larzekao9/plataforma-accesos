// Alta de un administrador por consola (nunca por la API). Lee la configuración de gestion/.env.local.
// Uso: npm run admin:crear -- <usuario> "<Nombre>"        (la contraseña se genera y se muestra UNA vez;
//      o define ADMIN_CLAVE en el entorno para elegirla, mínimo 10 caracteres)
import { randomBytes } from "node:crypto";
import { loadEnvFile } from "node:process";
import { join } from "node:path";
import { crearDb, leerConfigConexion } from "../gestion/src/datos/conexion.ts";
import { leerConfig } from "../gestion/src/config/index.ts";
import { crearAdministrador } from "../gestion/src/casos-uso/index.ts";
import { generadorSeguro } from "../gestion/src/seguridad/aleatorio.ts";

loadEnvFile(join(import.meta.dirname, "..", "gestion", ".env.local"));
const [usuario, nombre] = process.argv.slice(2);
if (!usuario || !nombre) { console.error('Uso: npm run admin:crear -- <usuario> "<Nombre>"'); process.exit(1); }
const clave = process.env.ADMIN_CLAVE ?? randomBytes(12).toString("base64url");
if (clave.length < 10) { console.error("La contraseña debe tener al menos 10 caracteres"); process.exit(1); }

const { db, cerrar } = crearDb(leerConfigConexion());
try {
  const a = await crearAdministrador({ db, config: leerConfig(), reloj: () => new Date(), gen: generadorSeguro }, { usuario, nombre, clave });
  console.log(`Administrador creado: ${a.usuario} (${a.id})`);
  if (!process.env.ADMIN_CLAVE) console.log(`Contraseña (se muestra solo ahora): ${clave}`);
} finally {
  await cerrar();
}
