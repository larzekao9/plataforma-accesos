// Arranca el producto de prueba en http://localhost:4000. Variables: VALIDADOR_URL, VALIDADOR_ISSUER, PRODUCTO_SLUG, PRODUCTO_API_KEY (opcional).
import { serve } from "@hono/node-server";
import { crearProductoPrueba } from "./producto-prueba.ts";

const e = process.env;
const manejar = crearProductoPrueba({
  sdk: { validadorUrl: e.VALIDADOR_URL ?? "http://localhost:3001", issuer: e.VALIDADOR_ISSUER ?? "http://localhost:3001", audience: e.PRODUCTO_SLUG ?? "microcurso", apiKey: e.PRODUCTO_API_KEY },
});
serve({ fetch: manejar, port: Number(e.PORT ?? 4000) }, (i) => { process.stdout.write(`producto de prueba en http://localhost:${i.port}\n`); });
