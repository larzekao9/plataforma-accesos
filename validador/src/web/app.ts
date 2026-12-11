import { ErrorApp, ErrorLimitadorNoDisponible, aRespuestaError, CABECERAS_EVENTO, EntrarSolicitudSchema, PinSchema, RenovarSolicitudSchema, TokenEnlaceSchema, ValidarSolicitudSchema, errorApp, ipDe, type ReglaRitmo } from "@plataforma/contratos";
import { sql } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { entrarDesdeProducto, jwks, intentarPin, recibirEvento, renovarToken, validarToken } from "../casos-uso/index.ts";
import { contexto, type Contexto } from "./contexto.ts";
import { MENSAJES_RECHAZO, paginaMensaje, paginaPin, paginaRedireccion } from "./paginas.ts";

const REGLAS = {
  portal: { max: 10, ventanaSegundos: 60 },
  lectura: { max: 120, ventanaSegundos: 60 },
  api: { max: 1200, ventanaSegundos: 60 },
} as const satisfies Record<string, ReglaRitmo>;

type Vars = { Variables: { ctx: Contexto; idPeticion: string } };

/**
 * API del validador (Hono). Solo depende de SU base: funciona con gestion apagado.
 * El token del link va en la RUTA: por eso no se registra la ruta real (solo `/a/:token`) y toda respuesta lleva
 * `Referrer-Policy: no-referrer` y `Cache-Control: no-store`.
 */
export function crearApp(obtener: () => Contexto = contexto): Hono<Vars> {
  const app = new Hono<Vars>();

  app.use("*", async (c, next) => {
    const id = c.req.header("x-request-id") ?? crypto.randomUUID();
    c.set("idPeticion", id);
    let ctx: Contexto;
    try { ctx = obtener(); } catch { return c.json({ error: "no_disponible", id_peticion: id }, 503); }
    c.set("ctx", ctx);
    const inicio = Date.now();
    await next();
    c.header("x-request-id", id);
    c.header("cache-control", c.res.headers.get("cache-control") ?? "no-store");
    c.header("referrer-policy", "no-referrer");
    c.header("x-content-type-options", "nosniff");
    c.header("x-frame-options", "DENY");
    if (!c.res.headers.has("content-security-policy")) c.header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'");
    ctx.log.hijo({ id_peticion: id }).info("petición", { metodo: c.req.method, ruta: c.req.routePath, estado: c.res.status, ms: Date.now() - inicio });
    // Etiquetas = RUTA COMO PATRÓN y estado: nunca el token del enlace ni ids de personas.
    ctx.metricas.contar("peticiones_total", { metodo: c.req.method, ruta: c.req.routePath, estado: String(c.res.status) }, 1, "Peticiones HTTP");
    ctx.metricas.observar("peticion_segundos", (Date.now() - inicio) / 1000, { ruta: c.req.routePath });
  });

  app.onError((e, c) => {
    const ctx = c.get("ctx"), id = c.get("idPeticion");
    if (e instanceof ErrorLimitadorNoDisponible) {
      ctx?.log.hijo({ id_peticion: id }).error("limitador distribuido no disponible", { error: e.causa });
      return c.json({ error: "no_disponible", id_peticion: id }, 503);
    }
    if (!(e instanceof ErrorApp)) ctx?.log.hijo({ id_peticion: id }).error("error inesperado", { error: e });
    const r = aRespuestaError(e);
    return c.json({ ...r.cuerpo, id_peticion: id }, r.estado as 400);
  });
  app.notFound((c) => c.json({ error: "no_encontrado", id_peticion: c.get("idPeticion") }, 404));

  const limitar = async (c: Context<Vars>, regla: keyof typeof REGLAS) => {
    const { limitador } = c.get("ctx");
    const espera = await limitador.consumir(`${regla}:${ipDe(c.req.raw)}`, REGLAS[regla]);
    if (espera > 0) throw new ErrorApp("demasiadas_peticiones", 429, `Espera ${espera} s`);
  };

  app.get("/salud", (c) => c.json({ ok: true }));

  // Métricas Prometheus. Protegidas con un Bearer (METRICAS_TOKEN); sin token configurado la ruta no existe.
  app.get("/metrics", async (c) => {
    const { metricas, metricasToken, deps } = c.get("ctx");
    if (!metricasToken || c.req.header("authorization") !== `Bearer ${metricasToken}`) return c.json({ error: "no_encontrado" }, 404);
    const estados = await deps.db.execute(sql`SELECT estado, count(*)::int AS n FROM validacion.credenciales GROUP BY estado`);
    const filas = (Array.isArray(estados) ? estados : (estados as { rows: unknown[] }).rows) as Array<{ estado: string; n: number }>;
    const extra: Record<string, number> = {};
    for (const f of filas) extra[`credenciales_${f.estado.toLowerCase()}`] = f.n;
    return c.text(metricas.texto(extra), 200, { "content-type": "text/plain; version=0.0.4" });
  });

  // Clave pública para verificar tokens (nunca la privada). Cacheable: el SDK la guarda y la renueva.
  app.get("/.well-known/jwks.json", async (c) => {
    await limitar(c, "lectura");
    return c.json(await jwks(c.get("ctx").deps), 200, { "cache-control": "public, max-age=300, stale-while-revalidate=3600", "access-control-allow-origin": "*" });
  });

  // ───────── Portal del cliente ─────────
  app.get("/a/:token", async (c) => {
    await limitar(c, "lectura");
    if (!TokenEnlaceSchema.safeParse(c.req.param("token")).success) return c.html(paginaMensaje("Enlace no válido", "Revisa que copiaste el enlace completo."), 404);
    return c.html(paginaPin(c.req.param("token")));
  });

  app.post("/a/:token", async (c) => {
    await limitar(c, "portal");
    const token = c.req.param("token");
    if (!TokenEnlaceSchema.safeParse(token).success) return c.html(paginaMensaje("Enlace no válido", "Revisa que copiaste el enlace completo."), 404);
    const cuerpo: Record<string, unknown> = await c.req.parseBody().catch(() => ({}));
    const pin = PinSchema.safeParse(cuerpo["pin"]);
    if (!pin.success) return c.html(paginaPin(token, "El PIN son 6 dígitos."), 400);

    const r = await intentarPin(c.get("ctx").deps, token, pin.data);
    c.get("ctx").metricas.contar("pin_resultados_total", { resultado: r.tipo === "rechazado" ? `rechazado_${r.motivo}` : r.tipo }, 1, "Resultado de los intentos de PIN en el portal");
    switch (r.tipo) {
      case "ok": {
        const origen = new URL(r.destino).origin;
        return c.html(paginaRedireccion(r.destino, r.token), 200, { "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action ${origen}; frame-ancestors 'none'` });
      }
      case "incorrecto": return c.html(paginaPin(token, "PIN incorrecto."), 401);
      case "bloqueado": return c.html(paginaMensaje("Demasiados intentos", `Vuelve a probar en ${r.minutos} minuto(s).`), 429, { "retry-after": String(r.minutos * 60) });
      case "rechazado": return c.html(paginaMensaje("Acceso no disponible", MENSAJES_RECHAZO[r.motivo]), 403);
    }
  });

  // ───────── Eventos de gestion (HMAC + anti-repetición + idempotencia) ─────────
  app.post("/v1/eventos", async (c) => {
    await limitar(c, "api");
    const { deps } = c.get("ctx");
    const r = await recibirEvento(deps, {
      cuerpo: await c.req.text(), firma: c.req.header(CABECERAS_EVENTO.firma) ?? null,
      marca: c.req.header(CABECERAS_EVENTO.marcaTiempo) ?? null, idempotencia: c.req.header(CABECERAS_EVENTO.idempotencia) ?? null,
    });
    c.get("ctx").metricas.contar("eventos_recibidos_total", { resultado: r.estado }, 1, "Eventos de gestion aplicados o repetidos");
    // Aplicado pero sin confirmar a gestion: se responde error para que gestion reenvíe hasta que la confirmación llegue.
    if (!r.confirmado) throw errorApp("no_disponible", "activacion_sin_confirmar");
    return c.json({ estado: r.estado });
  });

  // ───────── Validación con API key del producto ─────────
  app.post("/v1/validar", async (c) => {
    await limitar(c, "api");
    const entrada = ValidarSolicitudSchema.safeParse(await c.req.json().catch(() => null));
    if (!entrada.success) throw errorApp("entrada");
    return c.json(await validarToken(c.get("ctx").deps, c.req.header("authorization") ?? null, entrada.data.token));
  });

  // ───────── PIN pedido DENTRO del producto (API key del producto) ─────────
  app.post("/v1/entrar", async (c) => {
    // Límite por IP del servidor llamante antes de confiar en la IP de cliente incluida en el cuerpo.
    await limitar(c, "api");
    const entrada = EntrarSolicitudSchema.safeParse(await c.req.json().catch(() => null));
    if (!entrada.success) throw errorApp("entrada");
    // El límite por IP usa la IP REAL del cliente que el producto reenvía (si no, la del producto, que sería la misma para todos).
    const { deps, limitador, metricas } = c.get("ctx");
    const ip = entrada.data.ip ?? ipDe(c.req.raw);
    const espera = await limitador.consumir(`entrar:${ip}`, REGLAS.portal);
    if (espera > 0) return c.json({ ok: false, error: "bloqueado", minutos: Math.max(1, Math.ceil(espera / 60)) });
    const r = await entrarDesdeProducto(deps, c.req.header("authorization") ?? null, entrada.data.enlace, entrada.data.pin);
    metricas.contar("pin_resultados_total", { resultado: r.ok ? "ok" : r.error === "credenciales" ? "incorrecto" : r.error === "bloqueado" ? "bloqueado" : `rechazado_${r.error}` }, 1, "Resultado de los intentos de PIN en el portal");
    return c.json(r);
  });

  // ───────── Renovación transparente del token (API key del producto) ─────────
  app.post("/v1/renovar", async (c) => {
    await limitar(c, "api");
    const entrada = RenovarSolicitudSchema.safeParse(await c.req.json().catch(() => null));
    if (!entrada.success) throw errorApp("entrada");
    return c.json(await renovarToken(c.get("ctx").deps, c.req.header("authorization") ?? null, entrada.data.token));
  });

  return app;
}
