// Entrega los eventos de gestion al validador cada pocos segundos (en producción lo hace el cron de Vercel).
//   npm run outbox:local              (queda corriendo; Ctrl+C para detener)
//   npm run outbox:local -- --una-vez (una sola pasada)
import { join } from "node:path";
import { loadEnvFile } from "node:process";
import { crearLogger } from "@plataforma/contratos";
import { leerConfig } from "../gestion/src/config/index.ts";
import { crearDb, leerConfigConexion } from "../gestion/src/datos/conexion.ts";
import { procesarOutbox } from "../gestion/src/publicador/worker.ts";

loadEnvFile(join(import.meta.dirname, "..", "gestion", ".env.local"));
const config = leerConfig();
const { db, cerrar } = crearDb(leerConfigConexion());
const log = crearLogger({ servicio: "outbox-local" });
const unaVez = process.argv.includes("--una-vez");
let seguir = true;
process.on("SIGINT", () => { seguir = false; });

while (seguir) {
  const r = await procesarOutbox({
    db, validadorUrl: config.validadorUrl, eventosSecreto: config.eventosSecreto, reloj: () => new Date(), azar: Math.random,
    enviar: (url, init) => fetch(url, init), log,
  });
  if (unaVez) { process.stdout.write(`${JSON.stringify(r)}\n`); break; }
  await new Promise((ok) => setTimeout(ok, 3000));
}
await cerrar();
