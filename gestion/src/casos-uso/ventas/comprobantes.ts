import { errorApp } from "@plataforma/contratos";
import { eq } from "drizzle-orm";
import { registrar } from "../../auditoria/cadena.ts";
import type { Db } from "../../datos/conexion.ts";
import {
  ventaClientes, ventaComprobantes, ventaEntregas, ventaItems, ventaMovimientos, ventaPedidos,
} from "../../datos/esquema.ts";
import {
  MAX_UNIDADES_PEDIDO, transicionarPagoVenta, transicionarPedidoVenta, type Actor,
} from "../../dominio/index.ts";
import { cifrar } from "../../seguridad/datos-personales.ts";
import { emitirConcesion } from "../concesiones.ts";
import { errorDeDominio, esViolacionUnica, exigir, type Deps } from "../comun.ts";
import { descifrarOpcional, encolarAvisoAgente } from "./comun.ts";

export interface AprobacionResultado {
  readonly pedidoId: string;
  readonly codigo: string;
  readonly unidades: number;
  readonly entregasIds: string[];
}

/**
 * Aprueba un comprobante en UNA transacción atómica:
 *  - bloquea comprobante y pedido (FOR UPDATE);
 *  - emite una concesión por cada unidad (con savepoint via `tx` como `db`);
 *  - guarda `venta_entregas` con enlace+PIN cifrados;
 *  - inserta un único movimiento `venta`;
 *  - encola `pago_aprobado` sin enlaces ni PIN.
 */
export async function aprobarComprobante(d: Deps, admin: Actor, comprobanteId: number): Promise<AprobacionResultado> {
  exigir(admin, "revisar_pagos");
  const ahora = d.reloj();
  try {
    return await d.db.transaction(async (tx) => {
      const [comp] = await tx.select().from(ventaComprobantes).where(eq(ventaComprobantes.id, comprobanteId)).for("update");
      if (!comp) throw errorApp("no_encontrado");
      if (comp.estado !== "por_validar") throw errorApp("conflicto", "COMPROBANTE_YA_REVISADO");

      const [pedido] = await tx.select().from(ventaPedidos).where(eq(ventaPedidos.id, comp.pedidoId)).for("update");
      if (!pedido) throw errorApp("no_encontrado");

      const tPago = transicionarPagoVenta(pedido.pagoEstado, "pagado");
      if (!tPago.ok) throw errorDeDominio(tPago.error);
      const tPedido = transicionarPedidoVenta(pedido.pedidoEstado, "confirmado");
      if (!tPedido.ok) throw errorDeDominio(tPedido.error);

      const items = await tx.select().from(ventaItems).where(eq(ventaItems.pedidoId, pedido.id));
      const totalUnidades = items.reduce((s, i) => s + i.cantidad, 0);
      if (totalUnidades <= 0 || totalUnidades > MAX_UNIDADES_PEDIDO) {
        throw errorApp("conflicto", "LIMITE_UNIDADES");
      }

      await tx.update(ventaComprobantes)
        .set({ estado: "aprobado", revisadoPor: admin.id, revisadoEn: ahora })
        .where(eq(ventaComprobantes.id, comp.id));

      await tx.update(ventaPedidos)
        .set({ pagoEstado: tPago.valor, pedidoEstado: tPedido.valor, pagadoEn: ahora })
        .where(eq(ventaPedidos.id, pedido.id));

      const [cliente] = await tx.select().from(ventaClientes).where(eq(ventaClientes.id, pedido.clienteId));
      const nombreCliente = descifrarOpcional(d, cliente?.nombreCifrado);

      const entregasIds: string[] = [];
      const depsTx: Deps = { ...d, db: tx as unknown as Db };

      for (const item of items) {
        for (let unidad = 1; unidad <= item.cantidad; unidad++) {
          const em = await emitirConcesion(depsTx, admin, {
            producto_id: item.productoId,
            titular: nombreCliente ? { nombre: nombreCliente } : undefined,
            clave_idempotencia: `venta:${item.id}:${unidad}`,
          });
          const entregaId = d.gen.uuid();
          const secretoCifrado = cifrar(d.config.claveDatos, JSON.stringify({ enlace: em.enlace, pin: em.pin }));
          await tx.insert(ventaEntregas).values({
            id: entregaId,
            pedidoId: pedido.id,
            itemId: item.id,
            unidad,
            concesionId: em.concesionId,
            secretoCifrado,
            estado: "lista",
            creadoEn: ahora,
          });
          entregasIds.push(entregaId);
        }
      }

      await tx.insert(ventaMovimientos).values({
        tipo: "venta",
        pedidoId: pedido.id,
        montoCentavos: pedido.totalCentavos,
        metodo: "qr",
        registradoPor: admin.id,
        nota: null,
        en: ahora,
      });

      await encolarAvisoAgente(tx, d, {
        tipo: "pago_aprobado",
        pedidoCodigo: pedido.codigo,
        clienteId: pedido.clienteId,
        datos: { unidades: totalUnidades, totalBs: pedido.totalCentavos / 100, entregasIds },
      }, ahora);

      await registrar(tx, {
        actorId: admin.id,
        actorRol: admin.rol,
        accion: "venta.comprobante_aprobado",
        objetoTipo: "venta_pedido",
        objetoId: pedido.id,
        antes: { pago_estado: pedido.pagoEstado, pedido_estado: pedido.pedidoEstado },
        despues: { pago_estado: tPago.valor, pedido_estado: tPedido.valor, unidades: totalUnidades, comprobante_id: comp.id },
      }, ahora);

      return { pedidoId: pedido.id, codigo: pedido.codigo, unidades: totalUnidades, entregasIds };
    });
  } catch (err) {
    if (esViolacionUnica(err)) throw errorApp("conflicto", "Esa operación ya se usó en otro pedido");
    throw err;
  }
}

export async function rechazarComprobante(d: Deps, admin: Actor, comprobanteId: number, motivo: string): Promise<{ pedidoId: string; codigo: string }> {
  exigir(admin, "revisar_pagos");
  const motivoLimpio = motivo.trim().slice(0, 500);
  if (motivoLimpio.length < 3) throw errorApp("entrada", "MOTIVO_REQUERIDO");
  const ahora = d.reloj();

  return d.db.transaction(async (tx) => {
    const [comp] = await tx.select().from(ventaComprobantes).where(eq(ventaComprobantes.id, comprobanteId)).for("update");
    if (!comp) throw errorApp("no_encontrado");
    if (comp.estado !== "por_validar") throw errorApp("conflicto", "COMPROBANTE_YA_REVISADO");

    const [pedido] = await tx.select().from(ventaPedidos).where(eq(ventaPedidos.id, comp.pedidoId)).for("update");
    if (!pedido) throw errorApp("no_encontrado");

    const tPago = transicionarPagoVenta(pedido.pagoEstado, "rechazado");
    if (!tPago.ok) throw errorDeDominio(tPago.error);

    await tx.update(ventaComprobantes)
      .set({ estado: "rechazado", revisadoPor: admin.id, revisadoEn: ahora, motivo: motivoLimpio })
      .where(eq(ventaComprobantes.id, comp.id));

    await tx.update(ventaPedidos)
      .set({ pagoEstado: tPago.valor })
      .where(eq(ventaPedidos.id, pedido.id));

    await encolarAvisoAgente(tx, d, {
      tipo: "pago_rechazado",
      pedidoCodigo: pedido.codigo,
      clienteId: pedido.clienteId,
      datos: { motivo: motivoLimpio },
    }, ahora);

    await registrar(tx, {
      actorId: admin.id,
      actorRol: admin.rol,
      accion: "venta.comprobante_rechazado",
      objetoTipo: "venta_pedido",
      objetoId: pedido.id,
      antes: { pago_estado: pedido.pagoEstado },
      despues: { pago_estado: tPago.valor, comprobante_id: comp.id, motivo: motivoLimpio },
    }, ahora);

    return { pedidoId: pedido.id, codigo: pedido.codigo };
  });
}
