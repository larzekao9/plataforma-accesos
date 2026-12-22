import { createHash } from "node:crypto";
import {
  EntradaAvisarConversacionSchema, EntradaBuscarProductosSchema, EntradaCancelarPedidoSchema,
  EntradaConfirmarEntregaSchema, EntradaConsultarOfertasSchema, EntradaConsultarPoliticasSchema,
  EntradaCotizarCarritoSchema, EntradaCrearPedidoSchema, EntradaEstadoDePedidoSchema,
  EntradaInformacionNegocioSchema, EntradaMediosDeProductoSchema, EntradaModificarPedidoSchema,
  EntradaPedirPersonaSchema, EntradaReclamarEntregaSchema, EntradaRegistrarComprobanteSchema,
  EntradaSolicitarDevolucionSchema, ErrorAgente, ErrorApp, OPERACIONES_ESCRITURA_AGENTE,
  SalidaAvisarConversacionSchema, SalidaBuscarProductosSchema, SalidaCancelarPedidoSchema,
  SalidaConfirmarEntregaSchema, SalidaConsultarOfertasSchema, SalidaConsultarPoliticasSchema,
  SalidaCotizarCarritoSchema, SalidaCrearPedidoSchema, SalidaEstadoDePedidoSchema,
  SalidaInformacionNegocioSchema, SalidaMediosDeProductoSchema, SalidaModificarPedidoSchema,
  SalidaPedirPersonaSchema, SalidaReclamarEntregaSchema, SalidaRegistrarComprobanteSchema,
  SalidaSolicitarDevolucionSchema,
} from "@plataforma/contratos";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import {
  detectarMimePorBytes, guardarArchivoVenta, leerArchivoVenta, MAX_BYTES_IMAGEN_VENTA,
} from "../../datos/archivos-ventas.ts";
import {
  conversacionesCanal, idempotenciaAgente, productos, ventaClientes, ventaConfig,
  ventaEntregas, ventaFichas, ventaItems, ventaMedios, ventaPedidos, ventaPoliticas, ventaTareas,
} from "../../datos/esquema.ts";
import {
  calcularTotalCentavos, diaBolivia, horarioATexto, qrEstaVigente, todasEntregasEnviadas,
  transicionarEntregaVenta, type Horario,
} from "../../dominio/index.ts";
import { descifrar, indiceCiego } from "../../seguridad/datos-personales.ts";
import { esViolacionUnica, type Deps } from "../comun.ts";
import { obtenerOcrearCliente } from "./comun.ts";
import { estadoListoParaVender } from "./config.ts";
import { cancelarPedidoVenta, crearPedidoVenta, modificarPedidoVenta, registrarComprobanteVenta } from "./pedidos.ts";
import { solicitarReembolso } from "./reembolsos.ts";

const norm = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

const urlMedioPublico = (d: Deps, id: string): string =>
  `${d.config.urlPublicaGestion ?? "http://127.0.0.1:3100"}/api/publico/medios/${id}`;

function traducirErrorApp(e: unknown): never {
  if (e instanceof ErrorAgente) throw e;
  if (e instanceof ErrorApp) {
    if (e.codigo === "no_encontrado") throw new ErrorAgente(404, "pedido_no_existe", "No encontrado");
    if (e.mensaje === "QR_NO_VIGENTE") throw new ErrorAgente(409, "requiere_persona", "El QR de pago no está vigente");
    if (e.mensaje === "CANTIDAD_EXCEDIDA" || e.mensaje === "LIMITE_UNIDADES") throw new ErrorAgente(400, "cantidad_excedida", "Cantidad excede el máximo permitido");
    if (e.mensaje === "YA_CANCELADO") throw new ErrorAgente(409, "ya_cancelado", "El pedido ya está cancelado");
    if (e.mensaje === "YA_PAGADO") throw new ErrorAgente(409, "ya_pagado", "El pedido ya está pagado");
    if (e.mensaje === "PAGO_EN_REVISION") throw new ErrorAgente(409, "pago_en_revision", "El pago está en revisión");
    if (e.mensaje === "PEDIDO_NO_MODIFICABLE") throw new ErrorAgente(409, "pedido_no_elegible", "El pedido ya no se puede modificar");
    if (e.mensaje === "PEDIDO_NO_PAGADO") throw new ErrorAgente(409, "sin_pedido_pagado", "El pedido no está pagado");
    if (e.mensaje === "PRODUCTO_NO_DISPONIBLE" || e.mensaje === "ITEMS_VACIOS") throw new ErrorAgente(400, "items_invalidos", "Productos inválidos o no disponibles");
    if (e.codigo === "entrada") throw new ErrorAgente(400, "entrada_invalida", e.mensaje ?? "Entrada inválida");
    if (e.codigo === "conflicto") throw new ErrorAgente(409, "pedido_no_elegible", e.mensaje ?? "Conflicto con el estado actual");
  }
  throw new ErrorAgente(500, "error_interno", "Error interno");
}

function situacionDePedido(pedidoEstado: string, pagoEstado: string): string {
  if (pedidoEstado === "cancelado") return "Pedido cancelado.";
  if (pagoEstado === "reembolsado") return "Pedido reembolsado.";
  if (pedidoEstado === "completado") return "Pago confirmado y accesos enviados.";
  if (pagoEstado === "pagado") return "Pago confirmado; preparando entrega de accesos.";
  if (pagoEstado === "por_validar") return "Comprobante recibido; una persona lo está revisando.";
  if (pagoEstado === "rechazado") return "Comprobante rechazado; pendiente de un nuevo comprobante.";
  return "Pendiente de pago con QR.";
}

async function ejecutarSinIdempotencia(
  d: Deps,
  operacion: string,
  tenantId: string,
  cuerpo: unknown,
): Promise<{ http: number; respuesta: unknown }> {
  const ahora = d.reloj();

  switch (operacion) {
    case "buscarProductos": {
      const e = EntradaBuscarProductosSchema.safeParse(cuerpo ?? {});
      if (!e.success) throw new ErrorAgente(400, "entrada_invalida", "Parámetros inválidos");
      const estado = await estadoListoParaVender(d);
      if (!estado.listo) return { http: 200, respuesta: SalidaBuscarProductosSchema.parse({ productos: [] }) };

      const filas = await d.db
        .select({
          id: productos.id,
          slug: productos.slug,
          nombre: productos.nombre,
          tipo: productos.tipo,
          precioCentavos: ventaFichas.precioCentavos,
          descripcion: ventaFichas.descripcion,
          demoUrl: ventaFichas.demoUrl,
          maxPorPedido: ventaFichas.maxPorPedido,
        })
        .from(productos)
        .innerJoin(ventaFichas, eq(ventaFichas.productoId, productos.id))
        .where(and(eq(productos.estado, "ACTIVO"), eq(ventaFichas.publicado, true)))
        .orderBy(asc(ventaFichas.orden), asc(productos.nombre));

      const q = e.data.texto ? norm(e.data.texto) : "";
      const filtradas = q
        ? filas.filter((f) => q.split(" ").every((w) => norm(`${f.nombre} ${f.descripcion} ${f.slug}`).includes(w)))
        : filas;

      const prodIds = filtradas.map((f) => f.id);
      const medios = prodIds.length
        ? await d.db.select().from(ventaMedios)
          .where(and(inArray(ventaMedios.productoId, prodIds), eq(ventaMedios.tipo, "imagen")))
          .orderBy(asc(ventaMedios.orden))
        : [];
      const primeraFoto = new Map<string, string>();
      for (const m of medios) {
        if (!primeraFoto.has(m.productoId)) primeraFoto.set(m.productoId, urlMedioPublico(d, m.id));
      }

      const salida = SalidaBuscarProductosSchema.parse({
        productos: filtradas.map((f) => ({
          id: f.slug,
          nombre: f.nombre,
          categoria: "Digital",
          marca: "",
          descripcion: f.descripcion,
          precio_bs: f.precioCentavos / 100,
          stock: 1_000_000,
          precio_mayoreo_desde_unidades: 0,
          atributos: {},
          enlace: f.demoUrl,
          enlaceCategoria: null,
          foto: primeraFoto.get(f.id) ?? null,
          oferta: null,
        })),
      });
      return { http: 200, respuesta: salida };
    }

    case "cotizarCarrito": {
      const e = EntradaCotizarCarritoSchema.safeParse(cuerpo);
      if (!e.success) throw new ErrorAgente(400, "entrada_invalida", "Carrito inválido");
      const slugs = [...new Set(e.data.items.map((i) => i.productoId))];
      const filas = await d.db
        .select({
          slug: productos.slug,
          nombre: productos.nombre,
          estado: productos.estado,
          precioCentavos: ventaFichas.precioCentavos,
          publicado: ventaFichas.publicado,
          maxPorPedido: ventaFichas.maxPorPedido,
        })
        .from(productos)
        .innerJoin(ventaFichas, eq(ventaFichas.productoId, productos.id))
        .where(inArray(productos.slug, slugs));
      const porSlug = new Map(filas.map((f) => [f.slug, f]));
      const itemsCalc: Array<{ cantidad: number; precioCentavos: number }> = [];
      const lineas = e.data.items.map((it) => {
        const f = porSlug.get(it.productoId);
        if (!f || f.estado !== "ACTIVO" || !f.publicado) throw new ErrorAgente(400, "items_invalidos", "Producto no disponible");
        if (it.cantidad > f.maxPorPedido) throw new ErrorAgente(400, "cantidad_excedida", "Supera el máximo por pedido");
        itemsCalc.push({ cantidad: it.cantidad, precioCentavos: f.precioCentavos });
        return {
          productoId: f.slug,
          nombre: f.nombre,
          cantidad: it.cantidad,
          precio_unitario_bs: f.precioCentavos / 100,
          subtotal_bs: (f.precioCentavos * it.cantidad) / 100,
        };
      });
      const total = calcularTotalCentavos(itemsCalc);
      if (!total.ok) throw new ErrorAgente(400, total.error === "LIMITE_UNIDADES" ? "cantidad_excedida" : "items_invalidos", "Cantidad inválida");
      const totalBs = total.valor / 100;
      const salida = SalidaCotizarCarritoSchema.parse({
        ok: true,
        subtotal_bs: totalBs,
        descuento_bs: 0,
        lineas,
        envio_bs: 0,
        total_bs: totalBs,
        zona: null,
        moneda: "BOB",
        envioPorCotizar: false,
      });
      return { http: 200, respuesta: salida };
    }

    case "crearPedido": {
      const e = EntradaCrearPedidoSchema.safeParse(cuerpo);
      if (!e.success) throw new ErrorAgente(400, "entrada_invalida", "Datos de pedido inválidos");
      try {
        const ped = await crearPedidoVenta(d, {
          resourceId: e.data.resourceId,
          nombre: e.data.nombreCliente,
          reemplazar: e.data.reemplazar,
          items: e.data.items.map((i) => ({ productoSlug: i.productoId, cantidad: i.cantidad })),
        });
        const totalBs = ped.totalCentavos / 100;
        const salida = SalidaCrearPedidoSchema.parse({
          codigo: ped.codigo,
          tenantId,
          estado: "pendiente_pago",
          pedidoEstado: "creado",
          pagoEstado: "pendiente",
          tipoEntrega: "recojo",
          zona: null,
          items: ped.items.map((i) => ({
            productoId: i.slug,
            nombre: i.nombre,
            cantidad: i.cantidad,
            precio_unitario_bs: i.precioCentavos / 100,
            subtotal_bs: (i.precioCentavos * i.cantidad) / 100,
          })),
          subtotal_bs: totalBs,
          descuento_bs: 0,
          envio_bs: 0,
          total_bs: totalBs,
          creado: ped.creadoEn.toISOString(),
          direccion: null,
          entregaEstado: null,
          envioPorCotizar: false,
        });
        return { http: 200, respuesta: salida };
      } catch (err) {
        return traducirErrorApp(err);
      }
    }

    case "modificarPedido": {
      const e = EntradaModificarPedidoSchema.safeParse(cuerpo);
      if (!e.success) throw new ErrorAgente(400, "entrada_invalida", "Datos de modificación inválidos");
      try {
        const ped = await modificarPedidoVenta(d, {
          resourceId: e.data.resourceId,
          codigo: e.data.codigo,
          agregar: e.data.agregar?.map((i) => ({ productoSlug: i.productoId, cantidad: i.cantidad })),
          quitar: e.data.quitar,
          cantidades: e.data.cantidades?.map((i) => ({ productoSlug: i.productoId, cantidad: i.cantidad })),
        });
        const totalBs = ped.totalCentavos / 100;
        const salida = SalidaModificarPedidoSchema.parse({
          ok: true,
          pedido: {
            codigo: ped.codigo,
            tenantId,
            estado: "pendiente_pago",
            pedidoEstado: "creado",
            pagoEstado: "pendiente",
            tipoEntrega: "recojo",
            zona: null,
            items: ped.items.map((i) => ({
              productoId: i.slug,
              nombre: i.nombre,
              cantidad: i.cantidad,
              precio_unitario_bs: i.precioCentavos / 100,
              subtotal_bs: (i.precioCentavos * i.cantidad) / 100,
            })),
            subtotal_bs: totalBs,
            descuento_bs: 0,
            envio_bs: 0,
            total_bs: totalBs,
            creado: ped.creadoEn.toISOString(),
            direccion: null,
            entregaEstado: null,
            envioPorCotizar: false,
          },
          cambios: ped.cambios,
          entrega: null,
        });
        return { http: 200, respuesta: salida };
      } catch (err) {
        return traducirErrorApp(err);
      }
    }

    case "estadoDePedido": {
      const e = EntradaEstadoDePedidoSchema.safeParse(cuerpo);
      if (!e.success) throw new ErrorAgente(400, "entrada_invalida", "Consulta inválida");
      const indice = indiceCiego(d.config.claveIndice, e.data.resourceId);
      const [cli] = await d.db.select({ id: ventaClientes.id }).from(ventaClientes).where(eq(ventaClientes.canalIndice, indice));
      if (!cli) {
        if (e.data.codigo) throw new ErrorAgente(404, "pedido_no_existe", "Pedido no encontrado");
        return { http: 200, respuesta: SalidaEstadoDePedidoSchema.parse({ pedidos: [] }) };
      }
      const filtros = [eq(ventaPedidos.clienteId, cli.id)];
      if (e.data.codigo) filtros.push(eq(ventaPedidos.codigo, e.data.codigo.trim().toUpperCase()));
      const peds = await d.db.select().from(ventaPedidos).where(and(...filtros)).orderBy(desc(ventaPedidos.creadoEn)).limit(10);
      if (e.data.codigo && peds.length === 0) throw new ErrorAgente(404, "pedido_no_existe", "Pedido no encontrado");

      const pedIds = peds.map((p) => p.id);
      const its = pedIds.length
        ? await d.db
          .select({
            pedidoId: ventaItems.pedidoId,
            slug: productos.slug,
            nombre: ventaItems.nombre,
            cantidad: ventaItems.cantidad,
            precioCentavos: ventaItems.precioCentavos,
          })
          .from(ventaItems)
          .innerJoin(productos, eq(productos.id, ventaItems.productoId))
          .where(inArray(ventaItems.pedidoId, pedIds))
        : [];
      const itemsPorPedido = new Map<string, typeof its>();
      for (const it of its) {
        const arr = itemsPorPedido.get(it.pedidoId) ?? [];
        arr.push(it);
        itemsPorPedido.set(it.pedidoId, arr);
      }

      const salida = SalidaEstadoDePedidoSchema.parse({
        pedidos: peds.map((p) => {
          const totalBs = p.totalCentavos / 100;
          return {
            codigo: p.codigo,
            estado: p.pagoEstado === "pagado" ? "pagado" : p.pedidoEstado,
            pedidoEstado: p.pedidoEstado,
            pagoEstado: p.pagoEstado,
            situacion: situacionDePedido(p.pedidoEstado, p.pagoEstado),
            tipoEntrega: "recojo",
            zona: null,
            entrega: "digital",
            items: (itemsPorPedido.get(p.id) ?? []).map((i) => ({
              productoId: i.slug,
              nombre: i.nombre,
              cantidad: i.cantidad,
              precio_unitario_bs: i.precioCentavos / 100,
              subtotal_bs: (i.precioCentavos * i.cantidad) / 100,
            })),
            subtotal_bs: totalBs,
            total_bs: totalBs,
            delivery: null,
          };
        }),
      });
      return { http: 200, respuesta: salida };
    }

    case "registrarComprobante": {
      const e = EntradaRegistrarComprobanteSchema.safeParse(cuerpo);
      if (!e.success) throw new ErrorAgente(400, "entrada_invalida", "Comprobante inválido");
      const rawB64 = e.data.imagenBase64.replace(/^data:[^;]+;base64,/, "");
      const buf = Buffer.from(rawB64, "base64");
      if (buf.length === 0 || buf.length > MAX_BYTES_IMAGEN_VENTA) {
        throw new ErrorAgente(400, "imagen_invalida", "Imagen vacía o supera 5 MB");
      }
      const mime = detectarMimePorBytes(buf);
      if (mime !== "image/jpeg" && mime !== "image/png") {
        throw new ErrorAgente(400, "imagen_invalida", "La imagen debe ser JPG o PNG válida");
      }
      const dir = d.config.ventasArchivosDir ?? "/var/lib/plataforma-gestion/ventas";
      const guardado = await guardarArchivoVenta(dir, "comprobantes", buf, mime);
      try {
        const res = await registrarComprobanteVenta(d, {
          resourceId: e.data.resourceId,
          pedidoCodigo: e.data.pedidoCodigo,
          claveArchivo: guardado.clave,
          mime,
          sha256: guardado.sha256,
          datosLeidos: e.data.datosLeidos ?? null,
        });
        if (!res.ok) {
          if (res.motivo === "ambiguo") {
            throw new ErrorAgente(409, "comprobante_ambiguo", "Hay más de un pedido por pagar", { candidatos: res.candidatos });
          }
          if (res.motivo === "demasiados_comprobantes") {
            throw new ErrorAgente(429, "demasiados_comprobantes", "Demasiados comprobantes para este pedido");
          }
          throw new ErrorAgente(404, "sin_pedido_por_pagar", "No hay un pedido pendiente de pago");
        }
        const salida = SalidaRegistrarComprobanteSchema.parse({
          ok: true,
          comprobanteId: res.valor.comprobanteId,
          pedidoCodigo: res.valor.pedidoCodigo,
          totalBs: res.valor.totalCentavos / 100,
          montoLeidoBs: e.data.datosLeidos?.montoBs ?? null,
          validaciones: res.valor.validaciones,
          concepto: "pedido",
          estado: "por_validar",
        });
        return { http: 200, respuesta: salida };
      } catch (err) {
        return traducirErrorApp(err);
      }
    }

    case "cancelarPedido": {
      const e = EntradaCancelarPedidoSchema.safeParse(cuerpo);
      if (!e.success) throw new ErrorAgente(400, "entrada_invalida", "Datos inválidos");
      try {
        const r = await cancelarPedidoVenta(d, { resourceId: e.data.resourceId, codigo: e.data.codigo });
        return {
          http: 200,
          respuesta: SalidaCancelarPedidoSchema.parse({
            ok: true,
            codigo: r.codigo,
            stockRestaurado: false,
            pagoPendienteDeRevision: r.pagoPendienteDeRevision,
          }),
        };
      } catch (err) {
        return traducirErrorApp(err);
      }
    }

    case "solicitarDevolucion": {
      const e = EntradaSolicitarDevolucionSchema.safeParse(cuerpo);
      if (!e.success) throw new ErrorAgente(400, "entrada_invalida", "Datos de devolución inválidos");
      const indice = indiceCiego(d.config.claveIndice, e.data.resourceId);
      const [cli] = await d.db.select({ id: ventaClientes.id }).from(ventaClientes).where(eq(ventaClientes.canalIndice, indice));
      if (!cli) throw new ErrorAgente(404, "pedido_no_existe", "Pedido no encontrado");
      const [ped] = await d.db.select().from(ventaPedidos)
        .where(and(eq(ventaPedidos.codigo, e.data.pedidoCodigo.trim().toUpperCase()), eq(ventaPedidos.clienteId, cli.id)));
      if (!ped) throw new ErrorAgente(404, "pedido_no_existe", "Pedido no encontrado");
      try {
        const r = await solicitarReembolso(d, ped.id, e.data.motivo);
        return {
          http: 200,
          respuesta: SalidaSolicitarDevolucionSchema.parse({
            ok: true,
            devolucionId: r.id,
            montoEstimadoBs: ped.totalCentavos / 100,
          }),
        };
      } catch (err) {
        return traducirErrorApp(err);
      }
    }

    case "consultarPoliticas": {
      const e = EntradaConsultarPoliticasSchema.safeParse(cuerpo);
      if (!e.success) throw new ErrorAgente(400, "entrada_invalida", "Consulta inválida");
      const todas = await d.db.select().from(ventaPoliticas).where(eq(ventaPoliticas.estado, "publicada")).orderBy(asc(ventaPoliticas.orden));
      const palabras = norm(e.data.texto).split(" ").filter((w) => w.length >= 3);
      const puntuadas = todas.map((p) => {
        const bolsa = norm(`${p.titulo} ${p.texto}`);
        const coincidencias = palabras.length === 0 ? 1 : palabras.filter((w) => bolsa.includes(w)).length;
        return { p, puntaje: palabras.length === 0 ? 1 : coincidencias / palabras.length };
      }).filter((x) => x.puntaje > 0).sort((a, b) => b.puntaje - a.puntaje).slice(0, e.data.k ?? 3);

      return {
        http: 200,
        respuesta: SalidaConsultarPoliticasSchema.parse({
          hallazgos: puntuadas.map(({ p, puntaje }) => ({
            id: p.id,
            fuenteId: p.id,
            titulo: p.titulo,
            texto: p.texto,
            puntaje: Math.round(puntaje * 100) / 100,
          })),
        }),
      };
    }

    case "consultarOfertas": {
      const e = EntradaConsultarOfertasSchema.safeParse(cuerpo ?? {});
      if (!e.success) throw new ErrorAgente(400, "entrada_invalida", "Consulta inválida");
      return { http: 200, respuesta: SalidaConsultarOfertasSchema.parse({ ofertas: [] }) };
    }

    case "informacionNegocio": {
      const e = EntradaInformacionNegocioSchema.safeParse(cuerpo ?? {});
      if (!e.success) throw new ErrorAgente(400, "entrada_invalida", "Entrada inválida");
      const [cfg] = await d.db.select().from(ventaConfig).where(eq(ventaConfig.id, 1));
      const hoyIso = diaBolivia(ahora);
      const vigente = cfg ? qrEstaVigente({ clave: cfg.qrClave, titular: cfg.qrTitular, vigenteHasta: cfg.qrVigenteHasta }, hoyIso) : false;
      let qr: { mime: string; base64: string; vigenteHasta: string } | null = null;
      if (vigente && cfg?.qrClave && cfg.qrVigenteHasta) {
        try {
          const dir = d.config.ventasArchivosDir ?? "/var/lib/plataforma-gestion/ventas";
          const bytes = await leerArchivoVenta(dir, cfg.qrClave);
          qr = { mime: cfg.qrMime ?? "image/png", base64: bytes.toString("base64"), vigenteHasta: cfg.qrVigenteHasta };
        } catch {
          qr = null;
        }
      }
      const horarioTexto = cfg?.horario ? horarioATexto(cfg.horario as Horario) : "";
      const salida = SalidaInformacionNegocioSchema.parse({
        nombre: cfg?.nombre ?? "",
        rubro: cfg?.rubro ?? "",
        delivery: false,
        direccion: "",
        ubicacionLink: "",
        horarioTexto,
        recojoDireccion: "",
        recojoHorario: "",
        metodosPago: cfg?.qrTitular ? [{ tipo: "qr", nombre: "Pago con QR", detalle: `QR a nombre de ${cfg.qrTitular}` }] : [],
        qr,
        enlaceTienda: cfg?.sitioWeb?.startsWith("http") ? cfg.sitioWeb : null,
        descripcion: cfg?.descripcion ?? "",
        ciudad: cfg?.ciudad ?? "",
        trato: cfg?.trato ?? "usted",
      });
      return { http: 200, respuesta: salida };
    }

    case "pedirPersona": {
      const e = EntradaPedirPersonaSchema.safeParse(cuerpo);
      if (!e.success) throw new ErrorAgente(400, "entrada_invalida", "Solicitud inválida");
      const tareaId = await d.db.transaction(async (tx) => {
        const cli = await obtenerOcrearCliente(tx, d, e.data.resourceId, null, ahora);
        let pedidoId: string | null = null;
        if (e.data.pedidoCodigo) {
          const [ped] = await tx.select({ id: ventaPedidos.id }).from(ventaPedidos)
            .where(and(eq(ventaPedidos.codigo, e.data.pedidoCodigo.trim().toUpperCase()), eq(ventaPedidos.clienteId, cli.id)));
          pedidoId = ped?.id ?? null;
        }
        const [t] = await tx.insert(ventaTareas).values({
          clienteId: cli.id,
          pedidoId,
          resumen: e.data.resumen.trim().slice(0, 500),
          estado: "abierto",
          creadoEn: ahora,
        }).returning({ id: ventaTareas.id });
        return t!.id;
      });
      return { http: 200, respuesta: SalidaPedirPersonaSchema.parse({ ok: true, tareaId, motivo: e.data.resumen }) };
    }

    case "avisarConversacion": {
      const e = EntradaAvisarConversacionSchema.safeParse(cuerpo);
      if (!e.success) throw new ErrorAgente(400, "entrada_invalida", "Aviso de conversación inválido");
      await d.db.transaction(async (tx) => {
        const cli = await obtenerOcrearCliente(tx, d, e.data.resourceId, e.data.nombre, ahora);
        const ultimoEn = Number.isNaN(Date.parse(e.data.ultimoEn)) ? ahora : new Date(e.data.ultimoEn);
        const [prev] = await tx.select({ sinLeer: conversacionesCanal.sinLeer }).from(conversacionesCanal)
          .where(eq(conversacionesCanal.conversacionId, e.data.conversacionId));
        const sinLeer = e.data.ultimoAutor === "cliente" ? (prev?.sinLeer ?? 0) + 1 : 0;
        await tx.insert(conversacionesCanal).values({
          conversacionId: e.data.conversacionId,
          clienteId: cli.id,
          estado: e.data.pidePersona ? "pide_persona" : e.data.estado,
          tomadaPor: e.data.tomadaPor ?? null,
          ultimoAutor: e.data.ultimoAutor,
          vistaPrevia: e.data.vistaPrevia.slice(0, 500),
          ultimoEn,
          sinLeer,
          motivo: e.data.motivo ?? null,
        }).onConflictDoUpdate({
          target: conversacionesCanal.conversacionId,
          set: {
            estado: e.data.pidePersona ? "pide_persona" : e.data.estado,
            tomadaPor: e.data.tomadaPor ?? null,
            ultimoAutor: e.data.ultimoAutor,
            vistaPrevia: e.data.vistaPrevia.slice(0, 500),
            ultimoEn,
            sinLeer,
            motivo: e.data.motivo ?? null,
          },
        });
      });
      return { http: 200, respuesta: SalidaAvisarConversacionSchema.parse({ ok: true }) };
    }

    case "mediosDeProducto": {
      const e = EntradaMediosDeProductoSchema.safeParse(cuerpo);
      if (!e.success) throw new ErrorAgente(400, "entrada_invalida", "Producto inválido");
      const [p] = await d.db
        .select({ id: productos.id, demoUrl: ventaFichas.demoUrl })
        .from(productos)
        .innerJoin(ventaFichas, eq(ventaFichas.productoId, productos.id))
        .where(and(eq(productos.slug, e.data.productoId), eq(productos.estado, "ACTIVO"), eq(ventaFichas.publicado, true)));
      if (!p) throw new ErrorAgente(404, "items_invalidos", "Producto no encontrado");
      const lista = await d.db.select().from(ventaMedios).where(eq(ventaMedios.productoId, p.id)).orderBy(asc(ventaMedios.orden));
      return {
        http: 200,
        respuesta: SalidaMediosDeProductoSchema.parse({
          medios: lista.map((m) => ({
            id: m.id,
            tipo: m.tipo,
            mime: m.mime,
            url: urlMedioPublico(d, m.id),
            texto: m.texto,
          })),
          demoUrl: p.demoUrl,
        }),
      };
    }

    case "reclamarEntrega": {
      const e = EntradaReclamarEntregaSchema.safeParse(cuerpo);
      if (!e.success) throw new ErrorAgente(400, "entrada_invalida", "Solicitud inválida");
      const indice = indiceCiego(d.config.claveIndice, e.data.resourceId);
      const [cli] = await d.db.select({ id: ventaClientes.id }).from(ventaClientes).where(eq(ventaClientes.canalIndice, indice));
      if (!cli) throw new ErrorAgente(404, "pedido_no_existe", "Pedido no encontrado");
      const [ped] = await d.db.select().from(ventaPedidos)
        .where(and(eq(ventaPedidos.codigo, e.data.pedidoCodigo.trim().toUpperCase()), eq(ventaPedidos.clienteId, cli.id)));
      if (!ped) throw new ErrorAgente(404, "pedido_no_existe", "Pedido no encontrado");

      const filtros = [eq(ventaEntregas.pedidoId, ped.id), ne(ventaEntregas.estado, "anulada")];
      if (e.data.entregaId) filtros.push(eq(ventaEntregas.id, e.data.entregaId));
      const filas = await d.db
        .select({
          id: ventaEntregas.id,
          unidad: ventaEntregas.unidad,
          secretoCifrado: ventaEntregas.secretoCifrado,
          producto: ventaItems.nombre,
          de: ventaItems.cantidad,
        })
        .from(ventaEntregas)
        .innerJoin(ventaItems, eq(ventaItems.id, ventaEntregas.itemId))
        .where(and(...filtros))
        .orderBy(asc(ventaEntregas.unidad));

      const entregas = filas
        .filter((f) => Boolean(f.secretoCifrado))
        .map((f) => {
          const dec = JSON.parse(descifrar(d.config.claveDatos, f.secretoCifrado!)) as { enlace?: string; pin: string };
          return {
            id: f.id,
            producto: f.producto,
            unidad: f.unidad,
            de: f.de,
            enlace: dec.enlace ?? null,
            pin: dec.pin,
          };
        });
      return { http: 200, respuesta: SalidaReclamarEntregaSchema.parse({ entregas }) };
    }

    case "confirmarEntrega": {
      const e = EntradaConfirmarEntregaSchema.safeParse(cuerpo);
      if (!e.success) throw new ErrorAgente(400, "entrada_invalida", "Confirmación inválida");
      const res = await d.db.transaction(async (tx) => {
        const [ent] = await tx.select().from(ventaEntregas).where(eq(ventaEntregas.id, e.data.entregaId)).for("update");
        if (!ent) throw new ErrorAgente(404, "pedido_no_existe", "Entrega no encontrada");
        const [ped] = await tx.select().from(ventaPedidos).where(eq(ventaPedidos.id, ent.pedidoId)).for("update");
        if (!ped) throw new ErrorAgente(404, "pedido_no_existe", "Pedido no encontrado");

        let estadoFinal = ent.estado;
        if (e.data.estado === "enviada" && ent.estado === "lista") {
          const t = transicionarEntregaVenta(ent.estado, "enviada");
          if (t.ok) {
            estadoFinal = t.valor;
            await tx.update(ventaEntregas).set({
              estado: "enviada",
              mensajeExternoId: e.data.mensajeId ?? ent.mensajeExternoId,
              enviadaEn: ahora,
            }).where(eq(ventaEntregas.id, ent.id));
          }
        } else if (e.data.estado === "recibida" && (ent.estado === "enviada" || ent.estado === "lista")) {
          estadoFinal = "recibida";
          await tx.update(ventaEntregas).set({
            estado: "recibida",
            mensajeExternoId: e.data.mensajeId ?? ent.mensajeExternoId,
            enviadaEn: ent.enviadaEn ?? ahora,
            recibidaEn: ahora,
            secretoCifrado: null,
          }).where(eq(ventaEntregas.id, ent.id));
        }

        const todas = await tx.select({ estado: ventaEntregas.estado }).from(ventaEntregas).where(eq(ventaEntregas.pedidoId, ped.id));
        let pedidoCompletado = ped.pedidoEstado === "completado";
        if (!pedidoCompletado && ped.pedidoEstado === "confirmado" && todasEntregasEnviadas(todas.map((x) => x.estado))) {
          await tx.update(ventaPedidos).set({ pedidoEstado: "completado" }).where(eq(ventaPedidos.id, ped.id));
          pedidoCompletado = true;
        }
        return { ok: true as const, entregaId: ent.id, estado: estadoFinal, pedidoCompletado };
      });
      return { http: 200, respuesta: SalidaConfirmarEntregaSchema.parse(res) };
    }

    default:
      throw new ErrorAgente(404, "operacion_no_encontrada", `Operación desconocida: ${operacion}`);
  }
}

export async function ejecutarOperacionAgente(
  d: Deps,
  p: {
    readonly operacion: string;
    readonly tenantId: string;
    readonly idempotencyKey: string | null;
    readonly cuerpoCrudo: string;
  },
): Promise<{ http: number; respuesta: unknown }> {
  let cuerpo: unknown = {};
  if (p.cuerpoCrudo.trim()) {
    try { cuerpo = JSON.parse(p.cuerpoCrudo); } catch { throw new ErrorAgente(400, "json_invalido", "JSON inválido"); }
  }

  if (!OPERACIONES_ESCRITURA_AGENTE.has(p.operacion)) {
    return ejecutarSinIdempotencia(d, p.operacion, p.tenantId, cuerpo);
  }

  const clave = p.idempotencyKey?.trim();
  if (!clave) throw new ErrorAgente(400, "idempotency_key_requerida", "Falta cabecera Idempotency-Key");
  const hashCuerpo = createHash("sha256").update(p.cuerpoCrudo).digest("hex");
  const ahora = d.reloj();

  // Reservar o recuperar idempotencia
  let existente: typeof idempotenciaAgente.$inferSelect | undefined;
  try {
    await d.db.insert(idempotenciaAgente).values({
      clave,
      operacion: p.operacion,
      hashCuerpo,
      estado: "en_curso",
      creadoEn: ahora,
    });
  } catch (err) {
    if (!esViolacionUnica(err)) throw err;
    [existente] = await d.db.select().from(idempotenciaAgente).where(eq(idempotenciaAgente.clave, clave));
  }

  if (existente) {
    if (existente.hashCuerpo !== hashCuerpo || existente.operacion !== p.operacion) {
      throw new ErrorAgente(409, "idempotency_conflicto_parametros", "La clave de idempotencia se usó con otros parámetros");
    }
    if (existente.estado === "hecho") {
      return { http: existente.http ?? 200, respuesta: existente.respuesta };
    }
    const edadMs = ahora.getTime() - existente.creadoEn.getTime();
    if (edadMs <= 60_000) {
      throw new ErrorAgente(409, "idempotency_en_curso", "Operación en curso");
    }
    await d.db.update(idempotenciaAgente).set({ creadoEn: ahora }).where(eq(idempotenciaAgente.clave, clave));
  }

  try {
    const res = await ejecutarSinIdempotencia(d, p.operacion, p.tenantId, cuerpo);
    await d.db.update(idempotenciaAgente)
      .set({ estado: "hecho", http: res.http, respuesta: res.respuesta })
      .where(eq(idempotenciaAgente.clave, clave));
    return res;
  } catch (err) {
    if (err instanceof ErrorAgente && err.estado < 500) {
      const cuerpoErr = { codigo: err.codigo, error: err.mensaje, ...(err.detalles ? { detalles: err.detalles } : {}) };
      await d.db.update(idempotenciaAgente)
        .set({ estado: "hecho", http: err.estado, respuesta: cuerpoErr })
        .where(eq(idempotenciaAgente.clave, clave));
    } else {
      await d.db.delete(idempotenciaAgente).where(eq(idempotenciaAgente.clave, clave));
    }
    throw err;
  }
}

export async function obtenerMedioPublico(d: Deps, medioId: string): Promise<{ bytes: Buffer; mime: string } | null> {
  const [m] = await d.db
    .select({ claveArchivo: ventaMedios.claveArchivo, mime: ventaMedios.mime })
    .from(ventaMedios)
    .innerJoin(ventaFichas, eq(ventaFichas.productoId, ventaMedios.productoId))
    .innerJoin(productos, eq(productos.id, ventaMedios.productoId))
    .where(and(eq(ventaMedios.id, medioId), eq(ventaFichas.publicado, true), eq(productos.estado, "ACTIVO")));
  if (!m) return null;
  const dir = d.config.ventasArchivosDir ?? "/var/lib/plataforma-gestion/ventas";
  try {
    const bytes = await leerArchivoVenta(dir, m.claveArchivo);
    return { bytes, mime: m.mime };
  } catch {
    return null;
  }
}
