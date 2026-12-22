import { errorApp } from "@plataforma/contratos";
import { and, eq, inArray, isNotNull, lte, or } from "drizzle-orm";
import { registrar } from "../../auditoria/cadena.ts";
import type { Db } from "../../datos/conexion.ts";
import {
  avisosAgente, idempotenciaAgente, ventaClientes, ventaComprobantes, ventaEntregas, ventaItems, ventaPedidos,
} from "../../datos/esquema.ts";
import {
  DIAS_LIMPIEZA_SECRETOS, DIAS_SECRETO_SIN_ENVIAR, HORAS_CANCELACION_IMPAGO, transicionarEntregaVenta, transicionarPedidoVenta,
  type Actor,
} from "../../dominio/index.ts";
import { cifrar } from "../../seguridad/datos-personales.ts";
import { cambiarEstadoConcesion, emitirConcesion, regenerarPin } from "../concesiones.ts";
import { errorDeDominio, exigir, type Deps } from "../comun.ts";
import { descifrarOpcional, encolarAvisoAgente } from "./comun.ts";

/**
 * Repone un acceso perdido:
 * - tipo "enlace": revoca la concesión anterior, emite una nueva, crea nueva entrega y encola `entrega_lista`.
 * - tipo "pin": regenera solo el PIN y crea entrega solo con PIN (sin enlace) y encola `entrega_lista`.
 */
export async function reponerAcceso(
  d: Deps,
  admin: Actor,
  entregaId: string,
  opciones: { readonly tipo: "enlace" | "pin"; readonly motivo: string },
): Promise<{ nuevaEntregaId: string; concesionId: string; soloPin: boolean }> {
  exigir(admin, "revisar_pagos");
  const motivoLimpio = opciones.motivo.trim().slice(0, 500);
  if (motivoLimpio.length < 3) throw errorApp("entrada", "MOTIVO_REQUERIDO");
  const ahora = d.reloj();

  return d.db.transaction(async (tx) => {
    const [ent] = await tx.select().from(ventaEntregas).where(eq(ventaEntregas.id, entregaId)).for("update");
    if (!ent) throw errorApp("no_encontrado");
    const tAnular = transicionarEntregaVenta(ent.estado, "anulada");
    if (!tAnular.ok) throw errorDeDominio(tAnular.error);

    const [pedido] = await tx.select().from(ventaPedidos).where(eq(ventaPedidos.id, ent.pedidoId)).for("update");
    if (!pedido) throw errorApp("no_encontrado");
    if (pedido.pagoEstado !== "pagado") throw errorApp("conflicto", "PEDIDO_NO_PAGADO");

    const [item] = await tx.select().from(ventaItems).where(eq(ventaItems.id, ent.itemId));
    if (!item) throw errorApp("no_encontrado");

    const depsTx: Deps = { ...d, db: tx as unknown as Db };
    const nuevaEntregaId = d.gen.uuid();

    // Anular la entrega previa antes de crear la nueva para respetar el índice único parcial (item_id, unidad).
    await tx.update(ventaEntregas)
      .set({ estado: "anulada", secretoCifrado: null })
      .where(eq(ventaEntregas.id, ent.id));

    if (opciones.tipo === "pin") {
      const r = await regenerarPin(depsTx, admin, ent.concesionId);
      const secretoCifrado = cifrar(d.config.claveDatos, JSON.stringify({ pin: r.pin }));
      await tx.insert(ventaEntregas).values({
        id: nuevaEntregaId,
        pedidoId: pedido.id,
        itemId: item.id,
        unidad: ent.unidad,
        concesionId: ent.concesionId,
        secretoCifrado,
        estado: "lista",
        creadoEn: ahora,
      });

      await encolarAvisoAgente(tx, d, {
        tipo: "entrega_lista",
        pedidoCodigo: pedido.codigo,
        clienteId: pedido.clienteId,
        datos: { entregaId: nuevaEntregaId, soloPin: true },
      }, ahora);

      await registrar(tx, {
        actorId: admin.id,
        actorRol: admin.rol,
        accion: "venta.pin_repuesto",
        objetoTipo: "venta_entrega",
        objetoId: nuevaEntregaId,
        antes: { entrega_anterior: ent.id },
        despues: { concesion_id: ent.concesionId, motivo: motivoLimpio },
      }, ahora);

      return { nuevaEntregaId, concesionId: ent.concesionId, soloPin: true };
    }

    await cambiarEstadoConcesion(depsTx, admin, ent.concesionId, "revocar", motivoLimpio);
    const [cliente] = await tx.select().from(ventaClientes).where(eq(ventaClientes.id, pedido.clienteId));
    const nombreCliente = descifrarOpcional(d, cliente?.nombreCifrado);
    const em = await emitirConcesion(depsTx, admin, {
      producto_id: item.productoId,
      titular: nombreCliente ? { nombre: nombreCliente } : undefined,
      clave_idempotencia: `reponer:${ent.id}:${ahora.getTime()}`,
    });

    const secretoCifrado = cifrar(d.config.claveDatos, JSON.stringify({ enlace: em.enlace, pin: em.pin }));
    await tx.insert(ventaEntregas).values({
      id: nuevaEntregaId,
      pedidoId: pedido.id,
      itemId: item.id,
      unidad: ent.unidad,
      concesionId: em.concesionId,
      secretoCifrado,
      estado: "lista",
      creadoEn: ahora,
    });

    await encolarAvisoAgente(tx, d, {
      tipo: "entrega_lista",
      pedidoCodigo: pedido.codigo,
      clienteId: pedido.clienteId,
      datos: { entregaId: nuevaEntregaId, soloPin: false },
    }, ahora);

    await registrar(tx, {
      actorId: admin.id,
      actorRol: admin.rol,
      accion: "venta.acceso_repuesto",
      objetoTipo: "venta_entrega",
      objetoId: nuevaEntregaId,
      antes: { entrega_anterior: ent.id, concesion_anterior: ent.concesionId },
      despues: { concesion_id: em.concesionId, motivo: motivoLimpio },
    }, ahora);

    return { nuevaEntregaId, concesionId: em.concesionId, soloPin: false };
  });
}

/** Borra `secreto_cifrado` de lo recibido, de lo enviado hace más de 7 días y de lo que nadie reclamó en 30. */
export async function limpiarSecretos(d: Deps): Promise<{ limpiados: number }> {
  const ahora = d.reloj();
  const corte = new Date(ahora.getTime() - DIAS_LIMPIEZA_SECRETOS * 86_400_000);
  const corteSinEnviar = new Date(ahora.getTime() - DIAS_SECRETO_SIN_ENVIAR * 86_400_000);
  const filas = await d.db.update(ventaEntregas)
    .set({ secretoCifrado: null })
    .where(and(
      isNotNull(ventaEntregas.secretoCifrado),
      or(
        eq(ventaEntregas.estado, "recibida"),
        and(eq(ventaEntregas.estado, "enviada"), lte(ventaEntregas.enviadaEn, corte)),
        lte(ventaEntregas.creadoEn, corteSinEnviar),
      ),
    ))
    .returning({ id: ventaEntregas.id });
  return { limpiados: filas.length };
}

/** Cancela pedidos sin pago con más de 72 h, salvo que tengan un comprobante `por_validar`. */
export async function cancelarPedidosVencidos(d: Deps): Promise<{ cancelados: number }> {
  const ahora = d.reloj();
  const corte = new Date(ahora.getTime() - HORAS_CANCELACION_IMPAGO * 3600_000);
  return d.db.transaction(async (tx) => {
    const candidatos = await tx.select().from(ventaPedidos)
      .where(and(
        eq(ventaPedidos.pedidoEstado, "creado"),
        inArray(ventaPedidos.pagoEstado, ["pendiente", "rechazado"]),
        lte(ventaPedidos.creadoEn, corte),
      ))
      .for("update");

    let cancelados = 0;
    for (const p of candidatos) {
      const [comp] = await tx.select({ id: ventaComprobantes.id }).from(ventaComprobantes)
        .where(and(eq(ventaComprobantes.pedidoId, p.id), eq(ventaComprobantes.estado, "por_validar")));
      if (comp) continue;
      const t = transicionarPedidoVenta(p.pedidoEstado, "cancelado");
      if (!t.ok) continue;
      await tx.update(ventaPedidos)
        .set({ pedidoEstado: "cancelado", canceladoEn: ahora })
        .where(eq(ventaPedidos.id, p.id));
      await encolarAvisoAgente(tx, d, {
        tipo: "pedido_cancelado",
        pedidoCodigo: p.codigo,
        clienteId: p.clienteId,
        datos: { motivo: "Venció el plazo de 72 horas sin pago" },
      }, ahora);
      cancelados++;
    }
    return { cancelados };
  });
}

/** Tareas periódicas del módulo: las corre el proceso `outbox` cada pocos minutos. */
export async function mantenimientoVentas(d: Deps): Promise<{ secretosBorrados: number; pedidosCancelados: number }> {
  const { limpiados } = await limpiarSecretos(d);
  const { cancelados } = await cancelarPedidosVencidos(d);
  const hace = (dias: number) => new Date(d.reloj().getTime() - dias * 86_400_000);
  await d.db.delete(idempotenciaAgente).where(lte(idempotenciaAgente.creadoEn, hace(7)));
  await d.db.delete(avisosAgente).where(and(eq(avisosAgente.estado, "entregado"), lte(avisosAgente.creadoEn, hace(30))));
  return { secretosBorrados: limpiados, pedidosCancelados: cancelados };
}
