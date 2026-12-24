import {
  AccionAsignacionSchema, AccionConcesionSchema, AccionProductoSchema, AsignarProductoSchema, ConfirmacionActivacionSchema, CrearProductoSchema,
  CrearVendedorSchema, CABECERAS_EVENTO, EmitirConcesionSchema, LoginSchema, errorApp, hexIguales, verificarEntrega,
} from "@plataforma/contratos";
import {
  actualizarEstadoConversacionLocal, ajustarCupo, aprobarComprobante, asignarProducto,
  cambiarEstadoConcesion, confirmarActivacion, crearProducto, crearVendedor,
  ejecutarOperacionAgente, eliminarMedioProducto, emitirConcesion,
  guardarConfigVentas, guardarFichaProducto, guardarPolitica, guardarQrVentas,
  indicadoresDeGestion, iniciarReembolso, iniciarSesion, leerComprobanteImagen, leerNegocioPanel, leerQrImagenAdmin,
  listarAsignaciones, listarAuditoria, listarClientesPanel, listarConcesiones,
  listarConversacionesLocal, listarFichasPanel, listarProductos, listarVendedores,
  listarVentasPanel, nombreDe, obtenerMedioPublico, reactivarAsignacion, rechazarComprobante,
  regenerarApiKey, regenerarPin, reponerAcceso, reponerCupoAsignacion, reporteIngresosPanel,
  resolverReembolso, resumenPanelVentas, retirarAsignacion, subirMedioProducto, suspenderAsignacion,
} from "../casos-uso/index.ts";
import { detectarMimePorBytes, guardarArchivoVenta, MAX_BYTES_IMAGEN_VENTA } from "../datos/archivos-ventas.ts";
import { procesarOutbox } from "../publicador/worker.ts";
import { TTL_SESION_SEGUNDOS } from "../seguridad/sesion.ts";
import { conNivelDeLead, llamarBandejaAgente, traerMedioBandeja } from "./canal-bandeja.ts";
import { responderPorPartes } from "./por-partes.ts";
import { contexto, type Contexto } from "./contexto.ts";
import { crearRespuestaEnVivo } from "./en-vivo.ts";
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

    enVivo: m({ limite: "lectura", sesion: "personal", respetarCache: true }, async ({ req }) => crearRespuestaEnVivo(req)),

    ventas: {
      resumen: m({ limite: "lectura", sesion: "personal", permiso: "ver_ventas" }, async ({ actor, ctx }) =>
        json(await resumenPanelVentas(ctx.deps, actor))),
      pedidos: m({ limite: "lectura", sesion: "personal", permiso: "ver_ventas" }, async ({ actor, ctx }) =>
        json(await listarVentasPanel(ctx.deps, actor))),
      comprobanteImagen: m({ limite: "lectura", sesion: "personal", permiso: "revisar_pagos", idTexto: true }, async ({ actor, id, ctx }) => {
        const compId = Number(id);
        if (!Number.isInteger(compId) || compId <= 0) throw errorApp("no_encontrado");
        const img = await leerComprobanteImagen(ctx.deps, actor, compId);
        if (!img) throw errorApp("no_encontrado");
        return new Response(new Uint8Array(img.bytes), { status: 200, headers: { "content-type": img.mime } });
      }),
      comprobanteAccion: m({ limite: "escritura", sesion: "personal", permiso: "revisar_pagos", idTexto: true }, async ({ req, actor, id, ctx }) => {
        const compId = Number(id);
        if (!Number.isInteger(compId) || compId <= 0) throw errorApp("no_encontrado");
        const body = await req.json().catch(() => null) as { accion?: string; motivo?: string } | null;
        if (body?.accion === "aprobar") return json(await aprobarComprobante(ctx.deps, actor, compId));
        if (body?.accion === "rechazar") return json(await rechazarComprobante(ctx.deps, actor, compId, String(body.motivo ?? "")));
        throw errorApp("entrada");
      }),
      reembolsoIniciar: m({ limite: "escritura", sesion: "personal", permiso: "resolver_reembolso" }, async ({ req, actor, ctx }) => {
        const body = await req.json().catch(() => null) as { pedido_id?: string; motivo?: string } | null;
        if (!/^[0-9a-f-]{36}$/i.test(body?.pedido_id ?? "")) throw errorApp("entrada");
        return json(await iniciarReembolso(ctx.deps, actor, body!.pedido_id!, String(body?.motivo ?? "")), 201);
      }),
      reembolsoAccion: m({ limite: "escritura", sesion: "personal", permiso: "resolver_reembolso", id: true }, async ({ req, actor, id, ctx }) => {
        const body = await req.json().catch(() => null) as {
          accion?: string; entregas_ids?: string[]; monto_centavos?: number; nota?: string;
        } | null;
        if (body?.accion === "aprobar") {
          return json(await resolverReembolso(ctx.deps, actor, id, {
            accion: "aprobar",
            entregasIds: Array.isArray(body.entregas_ids) ? body.entregas_ids : [],
            montoCentavos: Number(body.monto_centavos ?? 0),
            nota: body.nota,
          }));
        }
        if (body?.accion === "rechazar") {
          return json(await resolverReembolso(ctx.deps, actor, id, { accion: "rechazar", nota: body.nota }));
        }
        throw errorApp("entrada");
      }),
      entregaAccion: m({ limite: "escritura", sesion: "personal", permiso: "revisar_pagos", id: true }, async ({ req, actor, id, ctx }) => {
        const body = await req.json().catch(() => null) as { accion?: string; motivo?: string } | null;
        if (body?.accion === "reponer_enlace") return json(await reponerAcceso(ctx.deps, actor, id, { tipo: "enlace", motivo: String(body.motivo ?? "") }));
        if (body?.accion === "reponer_pin") return json(await reponerAcceso(ctx.deps, actor, id, { tipo: "pin", motivo: String(body.motivo ?? "") }));
        throw errorApp("entrada");
      }),
      clientes: m({ limite: "lectura", sesion: "personal", permiso: "ver_ventas" }, async ({ actor, ctx }) =>
        json(await listarClientesPanel(ctx.deps, actor))),
      ingresos: m({ limite: "lectura", sesion: "personal", permiso: "ver_ventas" }, async ({ req, actor, ctx }) => {
        const u = new URL(req.url);
        return json(await reporteIngresosPanel(ctx.deps, actor, {
          periodo: u.searchParams.get("periodo") ?? "hoy",
          desde: u.searchParams.get("desde") ?? undefined,
          hasta: u.searchParams.get("hasta") ?? undefined,
        }));
      }),
      fichasListar: m({ limite: "lectura", sesion: "personal", permiso: "configurar_ventas" }, async ({ actor, ctx }) =>
        json(await listarFichasPanel(ctx.deps, actor))),
      fichaGuardar: m({ limite: "escritura", sesion: "personal", permiso: "configurar_ventas", id: true }, async ({ req, actor, id, ctx }) => {
        const body = await req.json().catch(() => null) as {
          precio_centavos?: number; descripcion?: string; demo_url?: string | null; publicado?: boolean; orden?: number; max_por_pedido?: number;
        } | null;
        if (!body) throw errorApp("entrada");
        await guardarFichaProducto(ctx.deps, actor, id, {
          precioCentavos: Number(body.precio_centavos),
          descripcion: String(body.descripcion ?? ""),
          demoUrl: body.demo_url ?? null,
          publicado: Boolean(body.publicado),
          orden: body.orden !== undefined ? Number(body.orden) : 0,
          maxPorPedido: body.max_por_pedido !== undefined ? Number(body.max_por_pedido) : 20,
        });
        return json({ ok: true });
      }),
      medioSubir: m({ limite: "escritura", sesion: "personal", permiso: "configurar_ventas" }, async ({ req, actor, ctx }) => {
        const form = await req.formData().catch(() => null);
        if (!form) throw errorApp("entrada");
        const productoId = String(form.get("producto_id") ?? "");
        const archivo = form.get("archivo");
        const texto = form.get("texto") ? String(form.get("texto")) : null;
        if (!productoId || !(archivo instanceof File)) throw errorApp("entrada");
        const bytes = Buffer.from(await archivo.arrayBuffer());
        return json(await subirMedioProducto(ctx.deps, actor, { productoId, bytes, texto }), 201);
      }),
      medioEliminar: m({ limite: "escritura", sesion: "personal", permiso: "configurar_ventas", id: true }, async ({ actor, id, ctx }) =>
        json(await eliminarMedioProducto(ctx.deps, actor, id))),
      negocioLeer: m({ limite: "lectura", sesion: "personal", permiso: "configurar_ventas" }, async ({ actor, ctx }) =>
        json(await leerNegocioPanel(ctx.deps, actor))),
      negocioGuardar: m({ limite: "escritura", sesion: "personal", permiso: "configurar_ventas" }, async ({ req, actor, ctx }) => {
        const body = await req.json().catch(() => null) as {
          nombre?: string; rubro?: string; descripcion?: string; horario?: unknown; ciudad?: string; sitio_web?: string; trato?: "usted" | "tu";
        } | null;
        if (!body) throw errorApp("entrada");
        return json(await guardarConfigVentas(ctx.deps, actor, {
          nombre: String(body.nombre ?? ""),
          rubro: body.rubro,
          descripcion: body.descripcion,
          horario: (body.horario as never) ?? undefined,
          ciudad: body.ciudad,
          sitioWeb: body.sitio_web,
          trato: body.trato,
        }));
      }),
      qrImagen: m({ limite: "lectura", sesion: "personal", permiso: "configurar_ventas" }, async ({ actor, ctx }) => {
        const img = await leerQrImagenAdmin(ctx.deps, actor);
        if (!img) throw errorApp("no_encontrado");
        return new Response(new Uint8Array(img.bytes), { status: 200, headers: { "content-type": img.mime } });
      }),
      qrSubir: m({ limite: "escritura", sesion: "personal", permiso: "configurar_ventas" }, async ({ req, actor, ctx }) => {
        const form = await req.formData().catch(() => null);
        if (!form) throw errorApp("entrada");
        const archivo = form.get("archivo");
        const titular = String(form.get("titular") ?? "");
        const cuenta = String(form.get("cuenta") ?? "");
        const banco = String(form.get("banco") ?? "");
        const vigenteHasta = String(form.get("vigente_hasta") ?? "");
        if (!(archivo instanceof File)) throw errorApp("entrada");
        const bytes = Buffer.from(await archivo.arrayBuffer());
        if (bytes.length === 0 || bytes.length > MAX_BYTES_IMAGEN_VENTA) throw errorApp("entrada", "IMAGEN_MAX_5MB");
        const mime = detectarMimePorBytes(bytes);
        if (mime !== "image/jpeg" && mime !== "image/png") throw errorApp("entrada", "IMAGEN_INVALIDA");
        const dir = ctx.deps.config.ventasArchivosDir ?? "/var/lib/plataforma-gestion/ventas";
        const g = await guardarArchivoVenta(dir, "qr", bytes, mime);
        await guardarQrVentas(ctx.deps, actor, { titular, cuenta, banco, clave: g.clave, mime, vigenteHasta });
        return json({ ok: true });
      }),
      politicaGuardar: m({ limite: "escritura", sesion: "personal", permiso: "configurar_ventas" }, async ({ req, actor, ctx }) => {
        const body = await req.json().catch(() => null) as {
          id?: number; titulo?: string; texto?: string; estado?: "borrador" | "publicada"; orden?: number;
        } | null;
        if (!body) throw errorApp("entrada");
        return json(await guardarPolitica(ctx.deps, actor, {
          id: body.id ? Number(body.id) : undefined,
          titulo: String(body.titulo ?? ""),
          texto: String(body.texto ?? ""),
          estado: body.estado === "publicada" ? "publicada" : "borrador",
          orden: body.orden !== undefined ? Number(body.orden) : 0,
        }));
      }),
      conversacionesListar: m({ limite: "lectura", sesion: "personal", permiso: "atender_conversaciones" }, async ({ actor, ctx }) =>
        json(await conNivelDeLead(ctx.deps.config, await listarConversacionesLocal(ctx.deps, actor), ctx.deps.reloj()))),
      conversacionVer: m({ limite: "lectura", sesion: "personal", permiso: "atender_conversaciones", idTexto: true }, async ({ id, ctx }) => {
        const r = await llamarBandejaAgente(ctx.deps.config, "GET", `/arm/bandeja/conversaciones/${encodeURIComponent(id)}/mensajes`, undefined, ctx.deps.reloj());
        if (!r.ok) return json({ error: r.motivo, mensaje: r.mensaje }, r.estado);
        await actualizarEstadoConversacionLocal(ctx.deps, id, { sinLeer: 0 });
        return json(r.datos);
      }),
      conversacionMedio: m({ limite: "lectura", sesion: "personal", permiso: "atender_conversaciones" }, async ({ req, ctx }) => {
        const medio = await traerMedioBandeja(ctx.deps.config, new URL(req.url).searchParams.get("id") ?? "", ctx.deps.reloj());
        if (!medio) throw errorApp("no_encontrado");
        return new Response(medio.bytes, { status: 200, headers: { "content-type": medio.mime, "x-content-type-options": "nosniff" } });
      }),
      conversacionAccion: m({ limite: "escritura", sesion: "personal", permiso: "atender_conversaciones", idTexto: true }, async ({ req, actor, id, ctx }) => {
        const body = await req.json().catch(() => null) as { accion?: string; texto?: string; idempotencia?: string } | null;
        const accion = body?.accion;
        if (!accion || !["tomar", "devolver", "responder", "olvidar", "recordar", "silenciar", "reanudar"].includes(accion)) throw errorApp("entrada");
        const nombre = await nombreDe(ctx.deps, actor);
        const texto = String(body?.texto ?? "").trim();
        if (accion === "responder" && (!texto || texto.length > 4000)) throw errorApp("entrada");
        if (accion === "recordar" || accion === "silenciar" || accion === "reanudar") {
          // «Enviar ahora» lee la charla con la IA antes de escribir: tarda más que un botón común.
          const r = await llamarBandejaAgente<{ ok: boolean; mensaje?: string }>(ctx.deps.config, "POST", `/arm/bandeja/conversaciones/${encodeURIComponent(id)}/recordatorio`,
            { usuario: nombre, accion: accion === "recordar" ? "enviar" : accion, idempotencia: String(body?.idempotencia ?? ctx.deps.gen.uuid()).slice(0, 100) }, ctx.deps.reloj(), fetch, 40_000);
          if (!r.ok) return json({ error: r.motivo, mensaje: r.mensaje }, r.estado);
          return r.datos.ok ? json(r.datos) : json({ error: "no_enviado", mensaje: r.datos.mensaje || "No se envió el recordatorio." }, 409);
        }
        const payload = accion === "responder"
          ? { texto, usuario: nombre, idempotencia: String(body?.idempotencia ?? ctx.deps.gen.uuid()).slice(0, 100) }
          : { usuario: nombre };
        const r = await llamarBandejaAgente(ctx.deps.config, "POST", `/arm/bandeja/conversaciones/${encodeURIComponent(id)}/${accion}`, payload, ctx.deps.reloj());
        if (!r.ok) return json({ error: r.motivo, mensaje: r.mensaje }, r.estado);
        if (accion === "tomar" || accion === "responder") await actualizarEstadoConversacionLocal(ctx.deps, id, { estado: "tomada", tomadaPor: nombre, sinLeer: 0 });
        else if (accion === "devolver") await actualizarEstadoConversacionLocal(ctx.deps, id, { estado: "agente", tomadaPor: null });
        return json(r.datos);
      }),
    },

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
      medio: m({ limite: "publico", sesion: "ninguna", id: true, respetarCache: true }, async ({ req, id, ctx }) => {
        const medio = await obtenerMedioPublico(ctx.deps, id);
        if (!medio) throw errorApp("no_encontrado");
        return responderPorPartes(req, new Uint8Array(medio.bytes), {
          "content-type": medio.mime,
          "cache-control": "public, max-age=3600",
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
