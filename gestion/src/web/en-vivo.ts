import postgres from "postgres";
import { leerConfigConexion } from "../datos/conexion.ts";

/**
 * Canal SSE en vivo (una sola conexión LISTEN `gestion_cambios` por proceso, repartida a todos los clientes).
 * No envía datos personales: solo el nombre del tema (`productos`, `pedidos`, `concesiones`, etc.).
 * Cierra automáticamente cada conexión a los 10 min para revalidar la sesión, y cierra todo al recibir SIGTERM.
 */
type Suscriptor = (tema: string) => void;

const suscriptores = new Set<Suscriptor>();
const cerradores = new Set<() => void>();
let clienteListen: ReturnType<typeof postgres> | null = null;
let iniciando = false;
let sigtermRegistrado = false;

function registrarSigterm() {
  if (sigtermRegistrado) return;
  sigtermRegistrado = true;
  const cerrarTodo = () => {
    for (const c of [...cerradores]) c();
    cerradores.clear();
    if (clienteListen) {
      void clienteListen.end({ timeout: 2 }).catch(() => {});
      clienteListen = null;
    }
  };
  process.on("SIGTERM", cerrarTodo);
  process.on("SIGINT", cerrarTodo);
}

async function asegurarListen(): Promise<void> {
  if (clienteListen || iniciando) return;
  iniciando = true;
  registrarSigterm();
  try {
    const { url } = leerConfigConexion();
    const sql = postgres(url, { max: 1, prepare: false, connection: { application_name: "gestion-en-vivo" } });
    clienteListen = sql;
    await sql.listen("gestion_cambios", (payload) => {
      const tema = payload.trim() || "general";
      for (const fn of suscriptores) fn(tema);
    });
  } catch {
    clienteListen = null;
  } finally {
    iniciando = false;
  }
}

export function crearRespuestaEnVivo(req: Request): Response {
  const enc = new TextEncoder();
  let cerrado = false;
  let latido: ReturnType<typeof setInterval> | undefined;
  let limite10m: ReturnType<typeof setTimeout> | undefined;
  let suscriptor: Suscriptor | undefined;

  const stream = new ReadableStream({
    async start(controller) {
      const enviar = (texto: string) => {
        if (cerrado) return;
        try { controller.enqueue(enc.encode(texto)); } catch { cerrar(); }
      };
      const cerrar = () => {
        if (cerrado) return;
        cerrado = true;
        if (latido) clearInterval(latido);
        if (limite10m) clearTimeout(limite10m);
        if (suscriptor) suscriptores.delete(suscriptor);
        cerradores.delete(cerrar);
        try { controller.close(); } catch { /* ya cerrado */ }
      };
      cerradores.add(cerrar);

      suscriptor = (tema) => enviar(`event: cambio\ndata: ${tema}\n\n`);
      suscriptores.add(suscriptor);
      await asegurarListen();

      enviar("retry: 2000\n\nevent: listo\ndata: ok\n\n");
      latido = setInterval(() => enviar(": latido\n\n"), 25_000);
      limite10m = setTimeout(() => cerrar(), 10 * 60 * 1000);
      req.signal.addEventListener("abort", cerrar);
    },
    cancel() {
      cerrado = true;
      if (latido) clearInterval(latido);
      if (limite10m) clearTimeout(limite10m);
      if (suscriptor) suscriptores.delete(suscriptor);
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
