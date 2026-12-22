import {
  AccionAsignacionSchema, AccionConcesionSchema, AccionProductoSchema, AsignarProductoSchema, ConfirmacionActivacionSchema, CrearProductoSchema,
  CrearVendedorSchema, CABECERAS_EVENTO, EmitirConcesionSchema, LoginSchema, errorApp, hexIguales, verificarEntrega,
} from "@plataforma/contratos";
import {
  ajustarCupo, asignarProducto, cambiarEstadoConcesion, confirmarActivacion, crearProducto, crearVendedor,
  ejecutarOperacionAgente, emitirConcesion, regenerarApiKey,
  indicadoresDeGestion, iniciarSesion, listarAsignaciones, listarAuditoria, listarConcesiones, listarProductos, listarVendedores, nombreDe,
  obtenerMedioPublico, reactivarAsignacion, regenerarPin, reponerCupoAsignacion, retirarAsignacion, suspenderAsignacion,
} from "../casos-uso/index.ts";
import { procesarOutbox } from "../publicador/worker.ts";
import { TTL_SESION_SEGUNDOS } from "../seguridad/sesion.ts";
import { contexto, type Contexto } from "./contexto.ts";
import { cookieSesion, json, manejar } from "./manejar.ts";

/**
 * Todas las rutas de la API. Los archivos de `src/app/api/**` son una línea que re-exporta una de estas funciones;
 * así se prueban sin levantar Next.
 */
export function crearRutas(obtener: () => Contexto = contexto) {
  const m = <S extends "personal" | "agente" | "ninguna", E = undefined>(...a: Parameters<typeof manejar<S, E>> extends [infer O, infer R, ...unknown[]] ? [O, R] : never) =>
    manejar<S, E>(a[0] as never, a[1] as never, obtener);

  return {
    login: m({ limite: "login", sesion: "ninguna", entrada: LoginSchema }, async ({ entrada, ctx }) => {
      const r = await iniciarSesion(ctx.deps, entrada);
      return json({ id: r.actor.id, rol: r.actor.rol, nombre: r.nombre }, 200, { "set-cookie": cookieSesion(r.token, ctx.cookieSegura, TTL_SESION_SEGUNDOS) });
    }),
    logout: m({ limite: "escritura", sesion: "ninguna" }, async ({ ctx }) =>
      json({ ok: true }, 200, { "set-cookie": cookieSesion("", ctx.cookieSegura, 0) })),
    yo: m({ limite: "lectura", sesion: "personal" }, async ({ actor, ctx }) =>
      json({ id: actor.id, rol: actor.rol, nombre: await nombreDe(ctx.deps, actor) })),

    productos: {
      listar: m({ limite: "lectura", sesion: "personal" }, async ({ actor, ctx }) => json(await listarProductos(ctx.deps, actor))),
      crear: m({ limite: "escritura", sesion: "personal", permiso: "crear_producto", entrada: CrearProductoSchema }, async ({ actor, ctx, entrada }) =>
        json(await crearProducto(ctx.deps, actor, entrada), 201)), // incluye `apiKey`: se muestra una sola vez
      accion: m({ limite: "escritura", sesion: "personal", permiso: "regenerar_api_key", id: true, entrada: AccionProductoSchema }, async ({ actor, ctx, id }) =>
        json(await regenerarApiKey(ctx.deps, actor, id))),
    },
    vendedores: {
      listar: m({ limite: "lectura", sesion: "personal", permiso: "crear_vendedor" }, async ({ actor, ctx }) => json(await listarVendedores(ctx.deps, actor))),
      crear: m({ limite: "escritura", sesion: "personal", permiso: "crear_vendedor", entrada: CrearVendedorSchema }, async ({ actor, ctx, entrada }) =>
        json(await crearVendedor(ctx.deps, actor, entrada), 201)),
    },
    asignaciones: {
      listar: m({ limite: "lectura", sesion: "personal" }, async ({ actor, ctx }) => json(await listarAsignaciones(ctx.deps, actor))),
      crear: m({ limite: "escritura", sesion: "personal", permiso: "asignar_producto", entrada: AsignarProductoSchema }, async ({ actor, ctx, entrada }) =>
        json(await asignarProducto(ctx.deps, actor, entrada), 201)),
      accion: m({ limite: "escritura", sesion: "personal", permiso: "ajustar_cupo", id: true, entrada: AccionAsignacionSchema }, async ({ actor, ctx, id, entrada }) => {
        const d = ctx.deps;
        switch (entrada.accion) {
          case "ajustar_cupo": return json(await ajustarCupo(d, actor, id, entrada.cupo_total));
          case "reponer_cupo": return json(await reponerCupoAsignacion(d, actor, id, entrada.cantidad, entrada.motivo));
          case "suspender": return json(await suspenderAsignacion(d, actor, id));
          case "reactivar": return json(await reactivarAsignacion(d, actor, id));
          case "retirar": return json(await retirarAsignacion(d, actor, id));
        }
      }),
    },
    concesiones: {
      listar: m({ limite: "lectura", sesion: "personal" }, async ({ actor, ctx }) => json(await listarConcesiones(ctx.deps, actor))),
      /** El enlace y el PIN salen UNA sola vez, en esta respuesta (no se guardan en claro en ningún lado). */
      emitir: m({ limite: "escritura", sesion: "personal", entrada: EmitirConcesionSchema }, async ({ actor, ctx, entrada, log }) => {
        const r = await emitirConcesion(ctx.deps, actor, entrada);
        log.info("concesión emitida", { concesion: r.concesionId });
        return json({ concesion_id: r.concesionId, estado: r.estado, enlace: r.enlace, pin: r.pin, vence: r.vence?.toISOString() ?? null }, 201);
      }),
      accion: m({ limite: "escritura", sesion: "personal", id: true, entrada: AccionConcesionSchema }, async ({ actor, ctx, id, entrada }) => {
        if (entrada.accion === "regenerar_pin") {
          const r = await regenerarPin(ctx.deps, actor, id);
          return json({ concesion_id: r.concesionId, pin: r.pin });
        }
        return json(await cambiarEstadoConcesion(ctx.deps, actor, id, entrada.accion, entrada.motivo));
      }),
    },
    auditoria: m({ limite: "lectura", sesion: "personal", permiso: "ver_auditoria" }, async ({ actor, ctx }) => json(await listarAuditoria(ctx.deps, actor))),

    agente: {
      operacion: m({ limite: "agente", sesion: "agente", operacion: true }, async ({ req, operacion, tenantId, ctx }) => {
        const cuerpoCrudo = await req.text();
        const r = await ejecutarOperacionAgente(ctx.deps, {
          operacion,
          tenantId,
          idempotencyKey: req.headers.get("idempotency-key"),
          cuerpoCrudo,
        });
        return json(r.respuesta, r.http);
      }),
    },

    publico: {
      medio: m({ limite: "publico", sesion: "ninguna", id: true, respetarCache: true }, async ({ id, ctx }) => {
        const medio = await obtenerMedioPublico(ctx.deps, id);
        if (!medio) throw errorApp("no_encontrado");
        return new Response(new Uint8Array(medio.bytes), {
          status: 200,
          headers: {
            "content-type": medio.mime,
            "cache-control": "public, max-age=3600",
          },
        });
      }),
    },

    /** Confirmación del validador (ACTIVANDO → ACTIVA): firmada con HMAC, sin sesión. */
    activacion: m({ limite: "interno", sesion: "ninguna" }, async ({ req, ctx }) => {
      const cuerpo = await req.text();
      const v = verificarEntrega({
        secreto: ctx.deps.config.eventosSecreto, firma: req.headers.get(CABECERAS_EVENTO.firma), marca: req.headers.get(CABECERAS_EVENTO.marcaTiempo),
        cuerpo, ahoraSegundos: Math.floor(ctx.deps.reloj().getTime() / 1000),
      });
      if (v !== "ok") throw errorApp("firma_invalida", v);
      const datos = ConfirmacionActivacionSchema.safeParse(JSON.parse(cuerpo || "null"));
      if (!datos.success) throw errorApp("entrada");
      const r = await confirmarActivacion(ctx.deps, datos.data);
      return json({ id: r.id, estado: r.estado });
    }),

    /**
     * Métricas Prometheus (Bearer CRON_SECRET). Lo importante para alertar: el ATRASO del outbox (si crece, el validador no se
     * entera de lo que pasa en gestion), concesiones que llevan demasiado en ACTIVANDO y la integridad de la auditoría.
     */
    metricas: m({ limite: "interno", sesion: "ninguna" }, async ({ req, ctx }) => {
      if (!ctx.cronSecreto || !hexIguales(req.headers.get("authorization") ?? "", `Bearer ${ctx.cronSecreto}`)) throw errorApp("sesion");
      const f = await indicadoresDeGestion(ctx.deps);
      return new Response(ctx.metricas.texto({
        outbox_pendientes: { valor: f.pendientes, ayuda: "Eventos sin entregar al validador" },
        outbox_atrasados: { valor: f.atrasados, ayuda: "Eventos con 12 o más intentos fallidos (alerta)" },
        outbox_edad_maxima_segundos: { valor: f.edadMaximaSegundos, ayuda: "Antigüedad del evento pendiente más viejo (alerta si > 300)" },
        concesiones_activando_antiguas: { valor: f.activandoAntiguas, ayuda: "Concesiones en ACTIVANDO hace más de 5 minutos (alerta)" },
        auditoria_integra: { valor: f.auditoriaIntegra ? 1 : 0, ayuda: "1 si la cadena de hashes de la auditoría está intacta (alerta si 0)" },
      }), { status: 200, headers: { "content-type": "text/plain; version=0.0.4", "cache-control": "no-store" } });
    }),

    /** Disparado por el cron de Vercel (cabecera Authorization: Bearer <CRON_SECRETO>). */
    cronOutbox: m({ limite: "interno", sesion: "ninguna" }, async ({ req, ctx, log }) => {
      const dado = req.headers.get("authorization") ?? "";
      if (!ctx.cronSecreto || !hexIguales(dado, `Bearer ${ctx.cronSecreto}`)) throw errorApp("sesion");
      const r = await procesarOutbox({
        db: ctx.deps.db, validadorUrl: ctx.deps.config.validadorUrl, eventosSecreto: ctx.deps.config.eventosSecreto,
        reloj: ctx.deps.reloj, azar: Math.random, enviar: (url, init) => fetch(url, init), log,
      });
      return json(r);
    }),
  };
}

export const rutas = crearRutas();
