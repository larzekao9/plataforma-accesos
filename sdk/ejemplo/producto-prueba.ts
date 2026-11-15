// PRODUCTO DE PRUEBA: un sitio mínimo protegido con el SDK. Sirve de ejemplo para integrar cualquier producto.
//
//   1. El portal del validador hace POST /entrar con `access_token` (el cliente ya puso su PIN).
//   2. El producto verifica el token con el SDK (offline) y abre SU PROPIA sesión local.
//   3. Mientras dura esa sesión no se consulta a la plataforma; cada tanto el producto RENUEVA el token en
//      segundo plano (el cliente no lo nota). Si la credencial fue suspendida o revocada, la renovación falla y
//      la sesión se cierra: ese es el límite documentado (se nota a más tardar en la siguiente renovación).
import { randomBytes } from "node:crypto";
import { crearValidador, type ConfigValidador } from "../src/index.ts";

export interface OpcionesProducto {
  readonly sdk: ConfigValidador;
  /** Cuánto dura la sesión local del producto (puede ser mucho más que el token). Por defecto 8 h. */
  readonly sesionSegundos?: number;
  /** Se renueva el token cuando le queda menos de esta fracción de vida. Por defecto 1/3. */
  readonly renovarCuandoQuedeFraccion?: number;
}

interface Sesion { token: string; exp: number; ttl: number; hasta: number; sub: string }

const html = (titulo: string, cuerpo: string, estado = 200) =>
  new Response(`<!doctype html><html lang="es"><meta charset="utf-8"><title>${titulo}</title><body style="font-family:system-ui;max-width:520px;margin:3rem auto"><h1>${titulo}</h1>${cuerpo}</body></html>`,
    { status: estado, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" } });

export function crearProductoPrueba(o: OpcionesProducto) {
  const acceso = crearValidador(o.sdk);
  const ahora = () => (o.sdk.ahora ? o.sdk.ahora() : new Date());
  const sesiones = new Map<string, Sesion>(); // en producción: cookie firmada o almacén de sesiones
  const sesionSeg = o.sesionSegundos ?? 8 * 3600;
  const fraccion = o.renovarCuandoQuedeFraccion ?? 1 / 3;
  const COOKIE = "producto_sesion";

  const cookieDe = (req: Request) => /(?:^|;\s*)producto_sesion=([^;]+)/.exec(req.headers.get("cookie") ?? "")?.[1];

  return async function manejar(req: Request): Promise<Response> {
    const url = new URL(req.url);

    // ── Entrada: el portal entrega el token con POST ──
    if (req.method === "POST" && url.pathname === "/entrar") {
      const token = String((await req.formData().catch(() => new FormData())).get("access_token") ?? "");
      const r = await acceso.verificar(token); // ← la integración: 2 líneas
      if (!r.valido) return html("Acceso denegado", `<p>No pudimos validar tu acceso (${r.motivo}). Vuelve a abrir tu enlace.</p>`, 401);
      const id = randomBytes(24).toString("base64url");
      sesiones.set(id, { token, exp: r.exp, ttl: r.exp - r.iat, hasta: ahora().getTime() + sesionSeg * 1000, sub: r.sub });
      return new Response(null, { status: 303, headers: { location: "/", "set-cookie": `${COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${sesionSeg}` } });
    }

    // ── Contenido protegido ──
    const id = cookieDe(req);
    const s = id ? sesiones.get(id) : undefined;
    if (!s || ahora().getTime() >= s.hasta) return html("Necesitas entrar", "<p>Abre el enlace que te dieron e ingresa tu PIN.</p>", 401);

    // Renovación transparente: cuando al token le queda poca vida se pide uno nuevo (sin PIN).
    const restante = s.exp - ahora().getTime() / 1000;
    if (restante < s.ttl * fraccion) {
      if (!o.sdk.apiKey) {
        if (restante <= 0) { sesiones.delete(id!); return html("Tu sesión terminó", "<p>Vuelve a abrir tu enlace.</p>", 401); }
      } else {
        const r = await acceso.renovar(s.token);
        if (r.renovado) { s.token = r.token; s.exp = r.exp; }
        else if (r.motivo === "vencido") { sesiones.delete(id!); return html("Tu sesión terminó", "<p>Vuelve a abrir tu enlace e ingresa tu PIN.</p>", 401); }
        else if (r.motivo !== "validador_no_disponible") { sesiones.delete(id!); return html("Acceso no disponible", "<p>Tu acceso ya no está vigente. Contacta a quien te lo entregó.</p>", 403); }
        else if (restante <= 0) { sesiones.delete(id!); return html("Tu sesión terminó", "<p>No pudimos renovarla. Vuelve a abrir tu enlace.</p>", 401); }
        // validador caído pero el token aún no venció: se sigue (degradación controlada)
      }
    }
    return html("Contenido protegido", `<p>Bienvenido. Tu acceso es <code>${s.sub.slice(0, 8)}…</code></p>`);
  };
}
