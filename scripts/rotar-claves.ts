// Rotación de la clave de firma. Uso: npm run claves:rotar            (rotación normal)
//                                     npm run claves:rotar -- --emergencia <kid>   (clave comprometida: se retira YA)
import { loadEnvFile } from "node:process";
import { join } from "node:path";
import { crearDb, leerConfigConexion } from "../validador/src/datos/conexion.ts";
import { leerConfig } from "../validador/src/config/index.ts";
import { enviarPorDefecto, retirarClaveYa, retirarClavesViejas, rotarClave } from "../validador/src/casos-uso/index.ts";

loadEnvFile(join(import.meta.dirname, "..", "validador", ".env.local"));
const { db, cerrar } = crearDb(leerConfigConexion());
try {
  const d = { db, config: leerConfig(), reloj: () => new Date(), enviar: enviarPorDefecto };
  const i = process.argv.indexOf("--emergencia");
  if (i >= 0) {
    const kid = process.argv[i + 1];
    if (!kid) throw new Error("Falta el kid: npm run claves:rotar -- --emergencia <kid>");
    const r = await retirarClaveYa(d, kid);
    console.log(r.existia ? `Clave ${kid} RETIRADA ya del JWKS.${r.nuevaActiva ? ` Nueva clave activa: ${r.nuevaActiva}.` : ""} Los clientes con tokens firmados con ella deberán volver a entrar con su PIN.` : `No existe la clave ${kid}.`);
  } else {
    const retiradas = await retirarClavesViejas(d);
    const { kid } = await rotarClave(d);
    console.log(`Clave nueva activa: ${kid}. Claves retiradas del JWKS: ${retiradas}.`);
  }
} finally { await cerrar(); }
