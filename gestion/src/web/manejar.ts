import { aRespuestaError, ErrorApp, ErrorLimitadorNoDisponible, errorApp } from "@plataforma/contratos";
import { ZodError, z } from "zod";
import { actorDeSesion } from "../casos-uso/index.ts";
import { puede, type Accion, type Actor } from "../dominio/index.ts";
import { contexto, type Contexto } from "./contexto.ts";
import { REGLAS_RITMO, ipDe, type ReglaRitmo } from "./ritmo.ts";
import type { Logger } from "../registro/log.ts";

/**
 * Envoltorio común de las rutas (decorator, como `manejar` de microcurso). Aplica SIEMPRE el mismo orden:
 *   1. id de petición + log   2. límite de ritmo por IP   3. origen (CSRF)   4. sesión y permiso
 *   5. id de la URL (uuid)    6. cuerpo JSON validado con zod   7. la ruta   8. errores unificados
 */
export const COOKIE_SESION = "gestion_sesion";

type TipoSesion = "personal" | "ninguna";
interface Opciones<S extends TipoSesion, E> {
  readonly limite: keyof typeof REGLAS_RITMO | null;
  readonly sesion: S;
  /** Con `personal`: permiso grueso por rol. Las reglas finas (pertenencia) las aplica cada caso de uso con `puede()`. */
  readonly permiso?: Accion;
  readonly id?: boolean;
  readonly entrada?: z.ZodType<E>;
}
export type Ctx<S extends TipoSesion, E> = {
  req: Request; entrada: E; id: string; ctx: Contexto; log: Logger; idPeticion: string;
} & (S extends "personal" ? { actor: Actor } : object);
export type ContextoRuta = { params: Promise<Record<string, string | string[] | undefined>> };

export function leerCookie(req: Request, nombre: string): string | undefined {
  for (const par of (req.headers.get("cookie") ?? "").split(";")) {
    const [k, ...v] = par.trim().split("=");
    if (k === nombre) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

export const cookieSesion = (valor: string, segura: boolean, maxEdad: number): string =>
  `${COOKIE_SESION}=${encodeURIComponent(valor)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxEdad}${segura ? "; Secure" : ""}`;

export function json(cuerpo: unknown, estado = 200, extra: Record<string, string> = {}): Response {
  return Response.json(cuerpo, { status: estado, headers: { "cache-control": "no-store", ...extra } });
}

/** Un POST desde otro origen (CSRF) se rechaza; los clientes sin cabecera Origin (curl, servidor a servidor) pasan. */
function origenValido(req: Request): boolean {
  if (req.method === "GET" || req.method === "HEAD") return true;
  const origen = req.headers.get("origin");
  if (!origen) return true;
  try { return new URL(origen).host === (req.headers.get("host") ?? new URL(req.url).host); } catch { return false; }
}

export function manejar<S extends TipoSesion, E = undefined>(
  o: Opciones<S, E>,
  ruta: (c: Ctx<S, E>) => Promise<Response>,
  obtener: () => Contexto = contexto,
): (req: Request, rc?: ContextoRuta) => Promise<Response> {
  return async (req, rc) => {
    const inicio = Date.now();
    const idPeticion = req.headers.get("x-request-id") ?? crypto.randomUUID();
    let ctx: Contexto;
    try { ctx = obtener(); } catch {
      return json({ error: "no_disponible", id_peticion: idPeticion }, 503); // configuración incompleta: sin detalles
    }
    const log = ctx.log.hijo({ id_peticion: idPeticion });
    const ruta_ = new URL(req.url).pathname;
    let estado = 500;
    let actor: Actor | undefined;
    try {
      if (o.limite) {
        const regla: ReglaRitmo = REGLAS_RITMO[o.limite];
        const espera = await ctx.limitador.consumir(`${o.limite}:${ipDe(req)}`, regla);
        if (espera > 0) throw new ErrorApp("demasiadas_peticiones", 429, `Espera ${espera} s`);
      }
      if (!origenValido(req)) throw errorApp("sin_permiso", "origen");

      const extra: Record<string, unknown> = {};
      if (o.sesion === "personal") {
        actor = (await actorDeSesion(ctx.deps, leerCookie(req, COOKIE_SESION))) ?? undefined;
        if (!actor) throw errorApp("sesion");
        if (o.permiso && !puede(actor, o.permiso)) throw errorApp("sin_permiso");
        extra.actor = actor;
      }

      let id = "";
      if (o.id) {
        const r = z.uuid().safeParse((await rc?.params)?.id);
        if (!r.success) throw errorApp("no_encontrado");
        id = r.data;
      }

      let entrada = undefined as E;
      if (o.entrada) {
        const crudo = await req.json().catch(() => null);
        const r = o.entrada.safeParse(crudo);
        if (!r.success) throw errorApp("entrada");
        entrada = r.data;
      }

      const res = await ruta({ req, entrada, id, ctx, log, idPeticion, ...extra } as Ctx<S, E>);
      estado = res.status;
      res.headers.set("x-request-id", idPeticion);
      res.headers.set("cache-control", "no-store");
      return res;
    } catch (e) {
      let r = aRespuestaError(e);
      if (e instanceof ErrorLimitadorNoDisponible) {
        log.error("limitador distribuido no disponible", { error: e.causa });
        r = { estado: 503, cuerpo: { error: "no_disponible" } };
      } else if (e instanceof ZodError) r = { estado: 400, cuerpo: { error: "entrada" } };
      else if (!(e instanceof ErrorApp)) log.error("error inesperado", { error: e }); // el cliente solo recibe "interno"
      estado = r.estado;
      return json({ ...r.cuerpo, id_peticion: idPeticion }, r.estado, { "x-request-id": idPeticion });
    } finally {
      log.info("petición", { metodo: req.method, ruta: ruta_, estado, ms: Date.now() - inicio, actor: actor?.id });
      // En las métricas los ids van como patrón (poca cardinalidad y ningún dato de personas).
      const patron = ruta_.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id");
      ctx.metricas.contar("peticiones_total", { metodo: req.method, ruta: patron, estado: String(estado) }, 1, "Peticiones HTTP");
      ctx.metricas.observar("peticion_segundos", (Date.now() - inicio) / 1000, { ruta: patron });
    }
  };
}
