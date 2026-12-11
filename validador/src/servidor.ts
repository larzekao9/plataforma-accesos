// Servidor Node del validador (desarrollo local y cualquier host con Node). En Vercel se usa api/index.ts.
import { serve } from "@hono/node-server";
import { crearApp } from "./web/app.ts";

const puerto = Number(process.env.PORT ?? 3001);
serve({ fetch: crearApp().fetch, port: puerto, hostname: process.env.HOST ?? "127.0.0.1" }, (i) => { process.stdout.write(`validador escuchando en http://localhost:${i.port}\n`); });
