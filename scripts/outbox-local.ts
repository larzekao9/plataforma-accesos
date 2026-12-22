// Worker local o de producción, con detención ordenada por SIGINT/SIGTERM.
import { join } from "node:path";
import { crearLogger } from "@plataforma/contratos";
import { leerConfig } from "../gestion/src/config/index.ts";
import { crearDb, leerConfigConexion } from "../gestion/src/datos/conexion.ts";
import { procesarOutbox } from "../gestion/src/publicador/worker.ts";
import { procesarAvisosAgente } from "../gestion/src/publicador/avisos-agente.ts";
import { mantenimientoVentas } from "../gestion/src/casos-uso/index.ts";
import { generadorSeguro } from "../gestion/src/seguridad/aleatorio.ts";
import { descifrar } from "../gestion/src/seguridad/datos-personales.ts";
import { cargarEntornoLocal, ejecutarBucle } from "./runtime-produccion.ts";

cargarEntornoLocal(join(import.meta.dirname, "..", "gestion", ".env.local"));
const config = leerConfig();
const conexion = leerConfigConexion();
const max = Number(process.env.OUTBOX_DB_POOL_MAX ?? 2);
if (!Number.isInteger(max) || max < 1 || max > 50) throw new Error("OUTBOX_DB_POOL_MAX debe ser un entero entre 1 y 50");
const log = crearLogger({ servicio: "outbox-local" });
const unaVez = process.argv.includes("--una-vez");
const detener = new AbortController();
const CADA_MANTENIMIENTO_MS = 10 * 60_000;
let proximoMantenimiento = 0;
const parar = () => detener.abort();
process.on("SIGINT", parar);
process.on("SIGTERM", parar);
try {
  const { db, cerrar } = crearDb({ ...conexion, max });
  await ejecutarBucle({
    signal: detener.signal, unaVez, cerrar,
    // Un solo evento por pasada en producción: evita que un lote largo exceda la reserva de 60 s.
    pasar: async () => {
      const r = await procesarOutbox({
        db, validadorUrl: config.validadorUrl, eventosSecreto: config.eventosSecreto,
        reloj: () => new Date(), azar: Math.random, lote: process.env.NODE_ENV === "production" ? 1 : undefined,
        enviar: (url, init) => fetch(url, init), log,
      });
      if (config.agenteUrl && config.agenteSecreto) {
        await procesarAvisosAgente({
          db, agenteUrl: config.agenteUrl, agenteSecreto: config.agenteSecreto,
          tenantId: config.ventasTenant ?? "kaxor",
          descifrarCanal: (c) => descifrar(config.claveDatos, c),
          reloj: () => new Date(), azar: Math.random,
          enviar: (url, init) => fetch(url, init), log,
        });
      }
      if (Date.now() >= proximoMantenimiento) {
        proximoMantenimiento = Date.now() + CADA_MANTENIMIENTO_MS;
        // Un fallo aquí no debe frenar la entrega de eventos: se reintenta en la siguiente vuelta.
        try {
          const m = await mantenimientoVentas({ db, config, reloj: () => new Date(), gen: generadorSeguro });
          if (m.secretosBorrados || m.pedidosCancelados) log.info("mantenimiento de ventas", { ...m });
        } catch (e) { log.error("mantenimiento de ventas falló", { error: e }); }
      }
      return r;
    },
    resultado: r => { if (unaVez) process.stdout.write(JSON.stringify(r) + "\n"); },
  });
} finally {
  process.off("SIGINT", parar);
  process.off("SIGTERM", parar);
}
