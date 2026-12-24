import { errorApp } from "@plataforma/contratos";
import { and, asc, desc, eq, gte, inArray, lt, ne } from "drizzle-orm";
import { registrar } from "../../auditoria/cadena.ts";
import {
  borrarArchivoVenta, detectarMimePorBytes, guardarArchivoVenta, leerArchivoVenta,
  MAX_BYTES_IMAGEN_VENTA, MAX_BYTES_VIDEO_VENTA,
} from "../../datos/archivos-ventas.ts";
import {
  concesiones, conversacionesCanal, productos, ventaClientes, ventaComprobantes,
  ventaConfig, ventaEntregas, ventaFichas, ventaItems, ventaMedios, ventaMovimientos,
  ventaPedidos, ventaPoliticas, ventaReembolsos,
} from "../../datos/esquema.ts";
import { diaBolivia, type Actor } from "../../dominio/index.ts";
import { descifrar } from "../../seguridad/datos-personales.ts";
import { exigir, type Deps } from "../comun.ts";
import { encolarAvisoAgente } from "./comun.ts";
import { estadoListoParaVender } from "./config.ts";

const dirArchivos = (d: Deps) => d.config.ventasArchivosDir ?? "/var/lib/plataforma-gestion/ventas";

export async function resumenPanelVentas(d: Deps, admin: Actor) {
  exigir(admin, "ver_ventas");
  const [porRevisar, pidenPersona, reembolsos, listo] = await Promise.all([
    d.db.select({ id: ventaComprobantes.id }).from(ventaComprobantes).where(eq(ventaComprobantes.estado, "por_validar")),
    d.db.select({ id: conversacionesCanal.conversacionId }).from(conversacionesCanal).where(eq(conversacionesCanal.estado, "pide_persona")),
    d.db.select({ id: ventaReembolsos.id }).from(ventaReembolsos).where(eq(ventaReembolsos.estado, "solicitado")),
    estadoListoParaVender(d),
  ]);
  return {
    porRevisar: porRevisar.length,
    pidenPersona: pidenPersona.length,
    reembolsosPendientes: reembolsos.length,
    listoParaVender: listo,
  };
}

export async function listarVentasPanel(d: Deps, admin: Actor) {
  exigir(admin, "ver_ventas");
  const [pedidos, clientes, items, comprobantes, entregas, reembolsos] = await Promise.all([
    d.db.select().from(ventaPedidos).orderBy(desc(ventaPedidos.creadoEn)).limit(100),
    d.db.select().from(ventaClientes),
    d.db.select().from(ventaItems),
    d.db.select().from(ventaComprobantes).orderBy(desc(ventaComprobantes.creadoEn)).limit(100),
    d.db.select().from(ventaEntregas).orderBy(asc(ventaEntregas.unidad)),
    d.db.select().from(ventaReembolsos).orderBy(desc(ventaReembolsos.creadoEn)).limit(100),
  ]);

  const cliMap = new Map(clientes.map((c) => [c.id, {
    id: c.id,
    canal: descifrar(d.config.claveDatos, c.canalCifrado),
    nombre: c.nombreCifrado ? descifrar(d.config.claveDatos, c.nombreCifrado) : null,
  }]));
  const itemsPorPed = new Map<string, typeof items>();
  for (const it of items) {
    const arr = itemsPorPed.get(it.pedidoId) ?? [];
    arr.push(it);
    itemsPorPed.set(it.pedidoId, arr);
  }
  const entPorPed = new Map<string, Array<{ id: string; itemId: string; unidad: number; concesionId: string; estado: string; enviadaEn: string | null; recibidaEn: string | null }>>();
  for (const en of entregas) {
    const arr = entPorPed.get(en.pedidoId) ?? [];
    arr.push({
      id: en.id,
      itemId: en.itemId,
      unidad: en.unidad,
      concesionId: en.concesionId,
      estado: en.estado,
      enviadaEn: en.enviadaEn?.toISOString() ?? null,
      recibidaEn: en.recibidaEn?.toISOString() ?? null,
    });
    entPorPed.set(en.pedidoId, arr);
  }
  const pedMap = new Map(pedidos.map((p) => [p.id, p]));

  return {
    porRevisar: comprobantes.filter((c) => c.estado === "por_validar").map((c) => {
      const ped = pedMap.get(c.pedidoId);
      const cli = ped ? cliMap.get(ped.clienteId) : undefined;
      return {
        id: c.id,
        pedidoId: c.pedidoId,
        pedidoCodigo: ped?.codigo ?? "",
        totalCentavos: ped?.totalCentavos ?? 0,
        clienteNombre: cli?.nombre ?? null,
        clienteCanal: cli?.canal ?? "",
        datosLeidos: c.datosLeidos,
        nroOperacion: c.nroOperacion,
        alertas: Array.isArray(c.alertas) ? c.alertas : [],
        creadoEn: c.creadoEn.toISOString(),
      };
    }),
    pedidos: pedidos.map((p) => {
      const cli = cliMap.get(p.clienteId);
      return {
        id: p.id,
        codigo: p.codigo,
        clienteId: p.clienteId,
        clienteNombre: cli?.nombre ?? null,
        clienteCanal: cli?.canal ?? "",
        pedidoEstado: p.pedidoEstado,
        pagoEstado: p.pagoEstado,
        totalCentavos: p.totalCentavos,
        creadoEn: p.creadoEn.toISOString(),
        pagadoEn: p.pagadoEn?.toISOString() ?? null,
        items: (itemsPorPed.get(p.id) ?? []).map((i) => ({
          id: i.id, nombre: i.nombre, cantidad: i.cantidad, precioCentavos: i.precioCentavos,
        })),
        entregas: entPorPed.get(p.id) ?? [],
      };
    }),
    reembolsos: reembolsos.map((r) => {
      const ped = pedMap.get(r.pedidoId);
      const cli = ped ? cliMap.get(ped.clienteId) : undefined;
      return {
        id: r.id,
        pedidoId: r.pedidoId,
        pedidoCodigo: ped?.codigo ?? "",
        totalCentavos: ped?.totalCentavos ?? 0,
        clienteNombre: cli?.nombre ?? null,
        motivo: r.motivo,
        estado: r.estado,
        montoCentavos: r.montoCentavos,
        nota: r.nota,
        creadoEn: r.creadoEn.toISOString(),
        entregas: (entPorPed.get(r.pedidoId) ?? []).filter((en) => en.estado !== "anulada"),
      };
    }),
  };
}

export async function leerComprobanteImagen(d: Deps, admin: Actor, comprobanteId: number): Promise<{ bytes: Buffer; mime: string } | null> {
  exigir(admin, "revisar_pagos");
  const [c] = await d.db.select({ claveArchivo: ventaComprobantes.claveArchivo, mime: ventaComprobantes.mime })
    .from(ventaComprobantes).where(eq(ventaComprobantes.id, comprobanteId));
  if (!c) return null;
  try {
    return { bytes: await leerArchivoVenta(dirArchivos(d), c.claveArchivo), mime: c.mime };
  } catch {
    return null;
  }
}

export async function leerQrImagenAdmin(d: Deps, admin: Actor): Promise<{ bytes: Buffer; mime: string } | null> {
  exigir(admin, "configurar_ventas");
  const [cfg] = await d.db.select({ qrClave: ventaConfig.qrClave, qrMime: ventaConfig.qrMime })
    .from(ventaConfig).where(eq(ventaConfig.id, 1));
  if (!cfg?.qrClave) return null;
  try {
    return { bytes: await leerArchivoVenta(dirArchivos(d), cfg.qrClave), mime: cfg.qrMime ?? "image/png" };
  } catch {
    return null;
  }
}

export async function listarClientesPanel(d: Deps, admin: Actor) {
  exigir(admin, "ver_ventas");
  const [clientes, pedidos, entregas, convs, movimientos] = await Promise.all([
    d.db.select().from(ventaClientes).orderBy(desc(ventaClientes.ultimoEn)).limit(200),
    d.db.select().from(ventaPedidos).orderBy(desc(ventaPedidos.creadoEn)),
    d.db.select({
      pedidoId: ventaEntregas.pedidoId,
      concesionId: ventaEntregas.concesionId,
      estado: ventaEntregas.estado,
      concesionEstado: concesiones.estado,
    }).from(ventaEntregas).innerJoin(concesiones, eq(concesiones.id, ventaEntregas.concesionId)),
    d.db.select().from(conversacionesCanal),
    d.db.select({ pedidoId: ventaMovimientos.pedidoId, monto: ventaMovimientos.montoCentavos }).from(ventaMovimientos),
  ]);

  const netoPorPedido = new Map<string, number>();
  for (const m of movimientos) netoPorPedido.set(m.pedidoId, (netoPorPedido.get(m.pedidoId) ?? 0) + m.monto);
  const convPorCliente = new Map(convs.map((c) => [c.clienteId, c.conversacionId]));
  const entPorPedido = new Map<string, Array<{ concesionId: string; estado: string; concesionEstado: string }>>();
  for (const en of entregas) {
    const arr = entPorPedido.get(en.pedidoId) ?? [];
    arr.push({ concesionId: en.concesionId, estado: en.estado, concesionEstado: en.concesionEstado });
    entPorPedido.set(en.pedidoId, arr);
  }

  return clientes.map((c) => {
    const susPedidos = pedidos.filter((p) => p.clienteId === c.id);
    const pagados = susPedidos.filter((p) => p.pagoEstado === "pagado" || p.pagoEstado === "reembolsado");
    const totalGastadoCentavos = pagados.reduce((s, p) => s + (netoPorPedido.get(p.id) ?? 0), 0);
    return {
      id: c.id,
      canal: descifrar(d.config.claveDatos, c.canalCifrado),
      nombre: c.nombreCifrado ? descifrar(d.config.claveDatos, c.nombreCifrado) : null,
      compras: pagados.length,
      totalGastadoCentavos,
      ultimoEn: c.ultimoEn.toISOString(),
      conversacionId: convPorCliente.get(c.id) ?? null,
      pedidos: susPedidos.map((p) => ({
        id: p.id,
        codigo: p.codigo,
        pedidoEstado: p.pedidoEstado,
        pagoEstado: p.pagoEstado,
        totalCentavos: p.totalCentavos,
        creadoEn: p.creadoEn.toISOString(),
        accesos: entPorPedido.get(p.id) ?? [],
      })),
    };
  });
}

/** Rango de fechas en zona America/La_Paz (UTC-4 fijo, sin cambio de horario). */
function inicioDiaLaPazUtc(fechaIso: string): Date {
  return new Date(`${fechaIso}T04:00:00.000Z`);
}

export async function reporteIngresosPanel(
  d: Deps,
  admin: Actor,
  filtro: { periodo?: string; desde?: string; hasta?: string },
) {
  exigir(admin, "ver_ventas");
  const ahora = d.reloj();
  const hoyIso = diaBolivia(ahora);
  let desdeDate: Date;
  let hastaDate = new Date(inicioDiaLaPazUtc(hoyIso).getTime() + 86_400_000);

  if (filtro.periodo === "7d") {
    desdeDate = new Date(inicioDiaLaPazUtc(hoyIso).getTime() - 6 * 86_400_000);
  } else if (filtro.periodo === "mes") {
    desdeDate = inicioDiaLaPazUtc(`${hoyIso.slice(0, 7)}-01`);
  } else if (filtro.periodo === "rango" && filtro.desde && /^\d{4}-\d{2}-\d{2}$/.test(filtro.desde)) {
    desdeDate = inicioDiaLaPazUtc(filtro.desde);
    if (filtro.hasta && /^\d{4}-\d{2}-\d{2}$/.test(filtro.hasta)) {
      hastaDate = new Date(inicioDiaLaPazUtc(filtro.hasta).getTime() + 86_400_000);
    }
  } else {
    desdeDate = inicioDiaLaPazUtc(hoyIso);
  }

  const movs = await d.db.select().from(ventaMovimientos)
    .where(and(gte(ventaMovimientos.en, desdeDate), lt(ventaMovimientos.en, hastaDate)))
    .orderBy(desc(ventaMovimientos.en));

  let cobradoCentavos = 0;
  let reembolsadoCentavos = 0;
  const pedidosVendidos = new Set<string>();
  for (const m of movs) {
    if (m.tipo === "venta") {
      cobradoCentavos += m.montoCentavos;
      pedidosVendidos.add(m.pedidoId);
    } else {
      reembolsadoCentavos += Math.abs(m.montoCentavos);
    }
  }

  const items = pedidosVendidos.size
    ? await d.db.select().from(ventaItems).where(inArray(ventaItems.pedidoId, [...pedidosVendidos]))
    : [];
  const porProductoMap = new Map<string, { productoId: string; nombre: string; unidades: number; montoCentavos: number }>();
  let unidades = 0;
  for (const it of items) {
    unidades += it.cantidad;
    const prev = porProductoMap.get(it.productoId) ?? { productoId: it.productoId, nombre: it.nombre, unidades: 0, montoCentavos: 0 };
    prev.unidades += it.cantidad;
    prev.montoCentavos += it.cantidad * it.precioCentavos;
    porProductoMap.set(it.productoId, prev);
  }

  return {
    zona: "America/La_Paz",
    desde: desdeDate.toISOString(),
    hasta: hastaDate.toISOString(),
    cobradoCentavos,
    reembolsadoCentavos,
    netoCentavos: cobradoCentavos - reembolsadoCentavos,
    unidades,
    porProducto: [...porProductoMap.values()].sort((a, b) => b.montoCentavos - a.montoCentavos),
  };
}

export async function listarFichasPanel(d: Deps, admin: Actor) {
  exigir(admin, "configurar_ventas");
  const [fichas, medios] = await Promise.all([
    d.db.select().from(ventaFichas),
    d.db.select().from(ventaMedios).orderBy(asc(ventaMedios.orden)),
  ]);
  const mediosPorProd = new Map<string, Array<{ id: string; tipo: string; mime: string; bytes: number; texto: string | null; orden: number; url: string }>>();
  for (const m of medios) {
    const arr = mediosPorProd.get(m.productoId) ?? [];
    arr.push({ id: m.id, tipo: m.tipo, mime: m.mime, bytes: m.bytes, texto: m.texto, orden: m.orden, url: `/api/publico/medios/${m.id}` });
    mediosPorProd.set(m.productoId, arr);
  }
  return fichas.map((f) => ({
    productoId: f.productoId,
    precioCentavos: f.precioCentavos,
    descripcion: f.descripcion,
    demoUrl: f.demoUrl,
    publicado: f.publicado,
    orden: f.orden,
    maxPorPedido: f.maxPorPedido,
    medios: mediosPorProd.get(f.productoId) ?? [],
  }));
}

export async function subirMedioProducto(
  d: Deps,
  admin: Actor,
  datos: { readonly productoId: string; readonly bytes: Buffer; readonly texto?: string | null },
) {
  exigir(admin, "configurar_ventas");
  const mime = detectarMimePorBytes(datos.bytes);
  if (!mime) throw errorApp("entrada", "FORMATO_NO_SOPORTADO");
  const tipo = mime === "video/mp4" ? "video" : "imagen";
  const limite = tipo === "video" ? MAX_BYTES_VIDEO_VENTA : MAX_BYTES_IMAGEN_VENTA;
  if (datos.bytes.length > limite) throw errorApp("entrada", tipo === "video" ? "VIDEO_MAX_16MB" : "IMAGEN_MAX_5MB");

  const [p] = await d.db.select({ id: productos.id }).from(productos).where(eq(productos.id, datos.productoId));
  if (!p) throw errorApp("no_encontrado");

  const guardado = await guardarArchivoVenta(dirArchivos(d), "medios", datos.bytes, mime);
  const ahora = d.reloj();
  const id = d.gen.uuid();
  await d.db.transaction(async (tx) => {
    const existentes = await tx.select({ id: ventaMedios.id }).from(ventaMedios).where(eq(ventaMedios.productoId, datos.productoId));
    await tx.insert(ventaMedios).values({
      id,
      productoId: datos.productoId,
      tipo,
      mime,
      claveArchivo: guardado.clave,
      bytes: guardado.bytes,
      texto: datos.texto?.trim().slice(0, 200) || null,
      orden: existentes.length + 1,
    });
    await encolarAvisoAgente(tx, d, { tipo: "tienda_actualizada" }, ahora);
    await registrar(tx, {
      actorId: admin.id, actorRol: admin.rol, accion: "venta.medio_subido", objetoTipo: "producto", objetoId: datos.productoId,
      despues: { medio_id: id, tipo, bytes: guardado.bytes },
    }, ahora);
  });
  return { id, tipo, mime, bytes: guardado.bytes, url: `/api/publico/medios/${id}` };
}

export async function eliminarMedioProducto(d: Deps, admin: Actor, medioId: string) {
  exigir(admin, "configurar_ventas");
  const ahora = d.reloj();
  const clave = await d.db.transaction(async (tx) => {
    const [m] = await tx.select().from(ventaMedios).where(eq(ventaMedios.id, medioId));
    if (!m) throw errorApp("no_encontrado");
    await tx.delete(ventaMedios).where(eq(ventaMedios.id, medioId));
    await encolarAvisoAgente(tx, d, { tipo: "tienda_actualizada" }, ahora);
    await registrar(tx, {
      actorId: admin.id, actorRol: admin.rol, accion: "venta.medio_eliminado", objetoTipo: "producto", objetoId: m.productoId,
      despues: { medio_id: medioId },
    }, ahora);
    return m.claveArchivo;
  });
  await borrarArchivoVenta(dirArchivos(d), clave);
  return { ok: true };
}

export async function leerNegocioPanel(d: Deps, admin: Actor) {
  exigir(admin, "configurar_ventas");
  const [cfg, politicas, listo] = await Promise.all([
    d.db.select().from(ventaConfig).where(eq(ventaConfig.id, 1)),
    d.db.select().from(ventaPoliticas).orderBy(asc(ventaPoliticas.orden), asc(ventaPoliticas.id)),
    estadoListoParaVender(d),
  ]);
  const c = cfg[0] ?? null;
  return {
    config: c ? {
      nombre: c.nombre,
      rubro: c.rubro,
      descripcion: c.descripcion,
      horario: c.horario,
      ciudad: c.ciudad,
      sitioWeb: c.sitioWeb,
      trato: c.trato,
      qrTitular: c.qrTitular,
      qrCuenta: c.qrCuenta,
      qrBanco: c.qrBanco,
      tieneQr: Boolean(c.qrClave),
      qrVigenteHasta: c.qrVigenteHasta,
    } : null,
    politicas,
    listoParaVender: listo,
  };
}

export async function listarConversacionesLocal(d: Deps, admin: Actor) {
  exigir(admin, "atender_conversaciones");
  const [convs, clientes, pedidos] = await Promise.all([
    d.db.select().from(conversacionesCanal).orderBy(desc(conversacionesCanal.ultimoEn)).limit(200),
    d.db.select().from(ventaClientes),
    d.db.select({ clienteId: ventaPedidos.clienteId, codigo: ventaPedidos.codigo, totalCentavos: ventaPedidos.totalCentavos, pagoEstado: ventaPedidos.pagoEstado })
      .from(ventaPedidos).where(ne(ventaPedidos.pedidoEstado, "cancelado")).orderBy(desc(ventaPedidos.creadoEn)),
  ]);
  // De cada cliente, el pedido que más atención pide: comprobante por revisar, después sin pagar, después pagado.
  const SITUACION = { por_validar: "por_revisar", pendiente: "por_pagar", rechazado: "por_pagar", pagado: "pagado", reembolsado: null } as const;
  const URGENCIA = { por_revisar: 0, por_pagar: 1, pagado: 2 } as const;
  const pedidoDe = new Map<string, { codigo: string; totalCentavos: number; situacion: keyof typeof URGENCIA }>();
  for (const p of pedidos) {
    const situacion = SITUACION[p.pagoEstado], antes = pedidoDe.get(p.clienteId);
    if (situacion && (!antes || URGENCIA[situacion] < URGENCIA[antes.situacion])) pedidoDe.set(p.clienteId, { codigo: p.codigo, totalCentavos: p.totalCentavos, situacion });
  }
  const cliMap = new Map(clientes.map((c) => [c.id, {
    canal: descifrar(d.config.claveDatos, c.canalCifrado),
    nombre: c.nombreCifrado ? descifrar(d.config.claveDatos, c.nombreCifrado) : null,
  }]));
  return convs.map((c) => {
    const cli = cliMap.get(c.clienteId);
    return {
      id: c.conversacionId,
      resourceId: cli?.canal ?? "",
      nombre: cli?.nombre ?? null,
      estado: c.estado,
      tomadaPor: c.tomadaPor,
      ultimoAutor: c.ultimoAutor,
      vistaPrevia: c.vistaPrevia,
      ultimoEn: c.ultimoEn.toISOString(),
      sinLeer: c.sinLeer,
      motivo: c.motivo,
      pedido: pedidoDe.get(c.clienteId) ?? null,
    };
  });
}

export async function actualizarEstadoConversacionLocal(
  d: Deps,
  conversacionId: string,
  cambios: { estado?: "agente" | "pide_persona" | "tomada"; tomadaPor?: string | null; sinLeer?: number },
) {
  await d.db.update(conversacionesCanal).set(cambios).where(eq(conversacionesCanal.conversacionId, conversacionId));
}
