// Rotación de la clave de firma: la activa pasa a RETIRANDO (sigue en el JWKS 24 h+ para tokens ya emitidos) y nace una nueva.
// También retira las claves cuya gracia ya venció. Uso: npm run claves:rotar
import { loadEnvFile } from "node:process";
import { join } from "node:path";
import { crearDb, leerConfigConexion } from "../validador/src/datos/conexion.ts";
import { leerConfig } from "../validador/src/config/index.ts";
import { enviarPorDefecto, retirarClavesViejas, rotarClave } from "../validador/src/casos-uso/index.ts";

loadEnvFile(join(import.meta.dirname, "..", "validador", ".env.local"));
const { db, cerrar } = crearDb(leerConfigConexion());
try {
  const d = { db, config: leerConfig(), reloj: () => new Date(), enviar: enviarPorDefecto };
  const retiradas = await retirarClavesViejas(d);
  const { kid } = await rotarClave(d);
  console.log(`Clave nueva activa: ${kid}. Claves retiradas del JWKS: ${retiradas}.`);
} finally { await cerrar(); }
