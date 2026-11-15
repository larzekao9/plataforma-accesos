// Crea una API key para un producto (la usa el producto para llamar a POST /v1/validar). Se muestra UNA vez; solo queda su hash.
// Uso: npm run apikey:crear -- <slug-del-producto>
import { loadEnvFile } from "node:process";
import { join } from "node:path";
import { crearDb, leerConfigConexion } from "../validador/src/datos/conexion.ts";
import { leerConfig } from "../validador/src/config/index.ts";
import { crearApiKey, enviarPorDefecto } from "../validador/src/casos-uso/index.ts";

loadEnvFile(join(import.meta.dirname, "..", "validador", ".env.local"));
const slug = process.argv[2];
if (!slug) { console.error("Uso: npm run apikey:crear -- <slug-del-producto>"); process.exit(1); }
const { db, cerrar } = crearDb(leerConfigConexion());
try {
  const clave = await crearApiKey({ db, config: leerConfig(), reloj: () => new Date(), enviar: enviarPorDefecto }, slug);
  console.log(`API key para "${slug}" (se muestra solo ahora; guárdala en el entorno del producto):\n${clave}`);
} finally { await cerrar(); }
