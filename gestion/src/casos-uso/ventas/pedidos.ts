import { errorApp } from "@plataforma/contratos";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import {
  productos, ventaClientes, ventaComprobantes, ventaConfig, ventaFichas, ventaItems, ventaPedidos,
} from "../../datos/esquema.ts";
import {
  calcularTotalCentavos, diaBolivia, MAX_UNIDADES_PEDIDO, puedeModificarOCancelar, qrEstaVigente,
  transicionarPagoVenta, transicionarPedidoVenta, validarDatosComprobante,
  type DatosComprobanteLeidos, type ValidacionesComprobante,
} from "../../dominio/index.ts";
import { indiceCiego } from "../../seguridad/datos-personales.ts";
import { errorDeDominio, esViolacionUnica, type Deps } from "../comun.ts";
import { obtenerOcrearCliente, siguienteCodigoPedido } from "./comun.ts";

export interface ItemEntradaVenta {
  readonly productoSlug: string;
  readonly cantidad: number;
}

export interface PedidoVentaCreado {
  readonly id: string;
  readonly codigo: string;
  readonly totalCentavos: number;
  readonly creadoEn: Date;
  readonly items: Array<{ productoId: string; slug: string; nombre: string; cantidad: number; precioCentavos: number }>;
}

/** Carga fichas publicadas de productos ACTIVOS por slug y verifica cantidades. */
async function resolverItemsPorSlug(
  tx: Parameters<Parameters<Deps["db"]["transaction"]>[0]>[0],
  entradas: readonly ItemEntradaVenta[],
) {
  if (entradas.length === 0) throw errorApp("entrada", "ITEMS_VACIOS");
  const agrupado = new Map<string, number>();
  for (const e of entradas) {
    if (!Number.isInteger(e.cantidad) || e.cantidad <= 0) throw errorApp("entrada", "CANTIDAD_INVALIDA");
    agrupado.set(e.productoSlug, (agrupado.get(e.productoSlug) ?? 0) + e.cantidad);
  }
  const slugs = [...agrupado.keys()];
  const filas = await tx
    .select({
      productoId: productos.id,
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
  const items: Array<{ productoId: string; slug: string; nombre: string; cantidad: number; precioCentavos: number }> = [];
  for (const [slug, cantidad] of agrupado) {
    const f = porSlug.get(slug);
    if (!f || f.estado !== "ACTIVO" || !f.publicado) throw errorApp("entrada", "PRODUCTO_NO_DISPONIBLE");
    if (cantidad > f.maxPorPedido) throw errorApp("conflicto", "CANTIDAD_EXCEDIDA");
    items.push({ productoId: f.productoId, slug: f.slug, nombre: f.nombre, cantidad, precioCentavos: f.precioCentavos });
  }
  const total = calcularTotalCentavos(items);
  if (!total.ok) throw errorDeDominio(total.error);
  return { items, totalCentavos: total.valor };
}

export async function crearPedidoVenta(
  d: Deps,
  entrada: { readonly resourceId: string; readonly nombre?: string | null; readonly items: readonly ItemEntradaVenta[]; readonly exigirQrVigente?: boolean; readonly reemplazar?: readonly string[] | null },
): Promise<PedidoVentaCreado> {
  const ahora = d.reloj();
  return d.db.transaction(async (tx) => {
    if (entrada.exigirQrVigente !== false) {
      const [cfg] = await tx.select().from(ventaConfig).where(eq(ventaConfig.id, 1));
      const hoy = diaBolivia(ahora);
      if (!cfg || !qrEstaVigente({ clave: cfg.qrClave, titular: cfg.qrTitular, vigenteHasta: cfg.qrVigenteHasta }, hoy)) {
        throw errorApp("conflicto", "QR_NO_VIGENTE");
      }
    }

    const cliente = await obtenerOcrearCliente(tx, d, entrada.resourceId, entrada.nombre, ahora);
    const { items, totalCentavos } = await resolverItemsPorSlug(tx, entrada.items);
    // Los pedidos que este sustituye se cancelan aquí mismo: o quedan los dos cambios o ninguno.
    for (const previo of new Set((entrada.reemplazar ?? []).map((c) => c.trim().toUpperCase()))) {
      const [p] = await tx.select().from(ventaPedidos)
        .where(and(eq(ventaPedidos.codigo, previo), eq(ventaPedidos.clienteId, cliente.id))).for("update");
      if (!p) throw errorApp("no_encontrado");
      if (!puedeModificarOCancelar(p.pedidoEstado, p.pagoEstado)) throw errorApp("conflicto", "PEDIDO_NO_MODIFICABLE");
      await tx.update(ventaPedidos).set({ pedidoEstado: "cancelado", canceladoEn: ahora }).where(eq(ventaPedidos.id, p.id));
    }
    const codigo = await siguienteCodigoPedido(tx);
    const id = d.gen.uuid();

    await tx.insert(ventaPedidos).values({
      id,
      codigo,
      clienteId: cliente.id,
      pedidoEstado: "creado",
      pagoEstado: "pendiente",
      totalCentavos,
      creadoEn: ahora,
    });

    for (const it of items) {
      await tx.insert(ventaItems).values({
        id: d.gen.uuid(),
        pedidoId: id,
        productoId: it.productoId,
        nombre: it.nombre,
        cantidad: it.cantidad,
        precioCentavos: it.precioCentavos,
      });
    }

    return { id, codigo, totalCentavos, creadoEn: ahora, items };
  });
}

export interface CambioPedido { readonly productoId: string; readonly nombre: string; readonly antes: number; readonly despues: number }

export async function modificarPedidoVenta(
  d: Deps,
  entrada: {
    readonly resourceId: string;
    readonly codigo: string;
    readonly agregar?: readonly ItemEntradaVenta[];
    readonly quitar?: readonly string[];
    readonly cantidades?: readonly ItemEntradaVenta[];
  },
): Promise<PedidoVentaCreado & { cambios: CambioPedido[] }> {
  const indice = indiceCiego(d.config.claveIndice, entrada.resourceId);
  return d.db.transaction(async (tx) => {
    const [pedido] = await tx.select().from(ventaPedidos).where(eq(ventaPedidos.codigo, entrada.codigo.trim().toUpperCase())).for("update");
    if (!pedido) throw errorApp("no_encontrado");

    const [dueno] = await tx.select({ id: ventaClientes.id }).from(ventaClientes)
      .where(and(eq(ventaClientes.id, pedido.clienteId), eq(ventaClientes.canalIndice, indice)));
    if (!dueno) throw errorApp("no_encontrado");

    if (!puedeModificarOCancelar(pedido.pedidoEstado, pedido.pagoEstado)) {
      throw errorApp("conflicto", "PEDIDO_NO_MODIFICABLE");
    }

    const actuales = await tx
      .select({ itemId: ventaItems.id, productoId: ventaItems.productoId, slug: productos.slug, nombre: ventaItems.nombre, cantidad: ventaItems.cantidad })
      .from(ventaItems)
      .innerJoin(productos, eq(productos.id, ventaItems.productoId))
      .where(eq(ventaItems.pedidoId, pedido.id));

    const mapa = new Map<string, number>(actuales.map((a) => [a.slug, a.cantidad]));
    for (const q of entrada.quitar ?? []) mapa.delete(q);
    for (const a of entrada.agregar ?? []) mapa.set(a.productoSlug, (mapa.get(a.productoSlug) ?? 0) + a.cantidad);
    for (const c of entrada.cantidades ?? []) {
      if (c.cantidad <= 0) mapa.delete(c.productoSlug);
      else mapa.set(c.productoSlug, c.cantidad);
    }

    const nuevasEntradas: ItemEntradaVenta[] = [...mapa.entries()].map(([productoSlug, cantidad]) => ({ productoSlug, cantidad }));
    const { items, totalCentavos } = await resolverItemsPorSlug(tx, nuevasEntradas);
    const totalUnidades = items.reduce((s, i) => s + i.cantidad, 0);
    if (totalUnidades > MAX_UNIDADES_PEDIDO) throw errorApp("conflicto", "LIMITE_UNIDADES");

    await tx.delete(ventaItems).where(eq(ventaItems.pedidoId, pedido.id));
    for (const it of items) {
      await tx.insert(ventaItems).values({
        id: d.gen.uuid(),
        pedidoId: pedido.id,
        productoId: it.productoId,
        nombre: it.nombre,
        cantidad: it.cantidad,
        precioCentavos: it.precioCentavos,
      });
    }
    await tx.update(ventaPedidos).set({ totalCentavos }).where(eq(ventaPedidos.id, pedido.id));

    const antes = new Map(actuales.map((a) => [a.slug, a]));
    const cambios: CambioPedido[] = [
      ...items.map((i) => ({ productoId: i.slug, nombre: i.nombre, antes: antes.get(i.slug)?.cantidad ?? 0, despues: i.cantidad })),
      ...actuales.filter((a) => !mapa.has(a.slug)).map((a) => ({ productoId: a.slug, nombre: a.nombre, antes: a.cantidad, despues: 0 })),
    ].filter((c) => c.antes !== c.despues);
    return { id: pedido.id, codigo: pedido.codigo, totalCentavos, creadoEn: pedido.creadoEn, items, cambios };
  });
}

export async function cancelarPedidoVenta(
  d: Deps,
  entrada: { readonly resourceId: string; readonly codigo: string },
): Promise<{ codigo: string; pagoPendienteDeRevision: boolean }> {
  const ahora = d.reloj();
  const indice = indiceCiego(d.config.claveIndice, entrada.resourceId);
  return d.db.transaction(async (tx) => {
    const [dueno] = await tx.select({ id: ventaClientes.id }).from(ventaClientes)
      .where(eq(ventaClientes.canalIndice, indice));
    if (!dueno) throw errorApp("no_encontrado");

    const [pedido] = await tx.select().from(ventaPedidos)
      .where(and(eq(ventaPedidos.codigo, entrada.codigo.trim().toUpperCase()), eq(ventaPedidos.clienteId, dueno.id)))
      .for("update");
    if (!pedido) throw errorApp("no_encontrado");
    if (pedido.pedidoEstado === "cancelado") throw errorApp("conflicto", "YA_CANCELADO");
    if (pedido.pagoEstado === "pagado" || pedido.pagoEstado === "reembolsado") throw errorApp("conflicto", "YA_PAGADO");
    if (pedido.pagoEstado === "por_validar") throw errorApp("conflicto", "PAGO_EN_REVISION");

    const t = transicionarPedidoVenta(pedido.pedidoEstado, "cancelado");
    if (!t.ok) throw errorDeDominio(t.error);

    await tx.update(ventaPedidos)
      .set({ pedidoEstado: "cancelado", canceladoEn: ahora })
      .where(eq(ventaPedidos.id, pedido.id));

    return { codigo: pedido.codigo, pagoPendienteDeRevision: false };
  });
}

export interface ResultadoRegistroComprobante {
  readonly comprobanteId: number;
  readonly pedidoId: string;
  readonly pedidoCodigo: string;
  readonly totalCentavos: number;
  readonly validaciones: ValidacionesComprobante;
  readonly alertas: string[];
}

export async function registrarComprobanteVenta(
  d: Deps,
  entrada: {
    readonly resourceId: string;
    readonly pedidoCodigo?: string | null;
    readonly claveArchivo: string;
    readonly mime: string;
    readonly sha256: string;
    readonly datosLeidos?: DatosComprobanteLeidos | null;
  },
): Promise<
  | { readonly ok: true; readonly valor: ResultadoRegistroComprobante }
  | { readonly ok: false; readonly motivo: "sin_pedido" | "demasiados_comprobantes" }
  | { readonly ok: false; readonly motivo: "ambiguo"; readonly candidatos: Array<{ codigo: string; totalBs: number }> }
> {
  const ahora = d.reloj();
  const indice = indiceCiego(d.config.claveIndice, entrada.resourceId);
  const codigoSolicitado = entrada.pedidoCodigo?.trim().toUpperCase() || null;

  try {
    return await d.db.transaction(async (tx) => {
      const [dueno] = await tx.select({ id: ventaClientes.id }).from(ventaClientes)
        .where(eq(ventaClientes.canalIndice, indice));
      if (!dueno) return { ok: false as const, motivo: "sin_pedido" as const };

      const filtros = [
        eq(ventaPedidos.clienteId, dueno.id),
        ne(ventaPedidos.pedidoEstado, "cancelado"),
        inArray(ventaPedidos.pagoEstado, ["pendiente", "rechazado"]),
      ];
      if (codigoSolicitado) filtros.push(eq(ventaPedidos.codigo, codigoSolicitado));

      const candidatos = await tx.select().from(ventaPedidos)
        .where(and(...filtros))
        .orderBy(asc(ventaPedidos.codigo))
        .for("update");

      if (candidatos.length === 0) return { ok: false as const, motivo: "sin_pedido" as const };
      if (candidatos.length > 1 && !codigoSolicitado) {
        return {
          ok: false as const,
          motivo: "ambiguo" as const,
          candidatos: candidatos.map((c) => ({ codigo: c.codigo, totalBs: c.totalCentavos / 100 })),
        };
      }

      const pedido = candidatos[0]!;
      const previos = await tx.select({ id: ventaComprobantes.id }).from(ventaComprobantes)
        .where(eq(ventaComprobantes.pedidoId, pedido.id));
      if (previos.length >= 5) return { ok: false as const, motivo: "demasiados_comprobantes" as const };

      const [cfg] = await tx.select({ titular: ventaConfig.qrTitular }).from(ventaConfig).where(eq(ventaConfig.id, 1));
      const nroOp = entrada.datosLeidos?.nroOperacion?.trim().slice(0, 60) || null;

      let operacionNueva = true;
      if (nroOp) {
        const [dupOp] = await tx.select({ id: ventaComprobantes.id }).from(ventaComprobantes)
          .where(and(eq(ventaComprobantes.nroOperacion, nroOp), inArray(ventaComprobantes.estado, ["aprobado", "por_validar"])));
        if (dupOp) operacionNueva = false;
      }

      const [dupImg] = await tx.select({ id: ventaComprobantes.id }).from(ventaComprobantes)
        .where(eq(ventaComprobantes.sha256, entrada.sha256));

      const { validaciones, alertas } = validarDatosComprobante(entrada.datosLeidos ?? {}, {
        totalCentavos: pedido.totalCentavos,
        titularEsperado: cfg?.titular ?? "",
        operacionNueva,
        pedidoCreadoEn: pedido.creadoEn,
        ahora,
      });
      if (dupImg) alertas.push("Esta imagen de comprobante ya se registró anteriormente");

      const tPago = transicionarPagoVenta(pedido.pagoEstado, "por_validar");
      if (!tPago.ok) throw errorDeDominio(tPago.error);

      const [creado] = await tx.insert(ventaComprobantes).values({
        pedidoId: pedido.id,
        claveArchivo: entrada.claveArchivo,
        mime: entrada.mime,
        sha256: entrada.sha256,
        estado: "por_validar",
        datosLeidos: entrada.datosLeidos ?? null,
        nroOperacion: nroOp,
        alertas,
        creadoEn: ahora,
      }).returning({ id: ventaComprobantes.id });

      await tx.update(ventaPedidos)
        .set({ pagoEstado: tPago.valor })
        .where(eq(ventaPedidos.id, pedido.id));

      return {
        ok: true as const,
        valor: {
          comprobanteId: creado!.id,
          pedidoId: pedido.id,
          pedidoCodigo: pedido.codigo,
          totalCentavos: pedido.totalCentavos,
          validaciones,
          alertas,
        },
      };
    });
  } catch (err) {
    if (esViolacionUnica(err)) throw errorApp("conflicto", "YA_TIENE_COMPROBANTE_POR_VALIDAR");
    throw err;
  }
}
