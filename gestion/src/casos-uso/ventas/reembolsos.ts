import { errorApp } from "@plataforma/contratos";
import { and, eq, inArray, ne } from "drizzle-orm";
import { registrar } from "../../auditoria/cadena.ts";
import type { Db } from "../../datos/conexion.ts";
import {
  ventaEntregas, ventaMovimientos, ventaPedidos, ventaReembolsoEntregas, ventaReembolsos,
} from "../../datos/esquema.ts";
import { transicionarEntregaVenta, transicionarPagoVenta, type Actor, type EstadoPagoVenta } from "../../dominio/index.ts";
import { cambiarEstadoConcesion } from "../concesiones.ts";
import { errorDeDominio, esViolacionUnica, exigir, type Deps } from "../comun.ts";
import { encolarAvisoAgente } from "./comun.ts";

export async function solicitarReembolso(d: Deps, pedidoId: string, motivo: string): Promise<{ id: string; codigo: string }> {
  const motivoLimpio = motivo.trim().slice(0, 500);
  if (motivoLimpio.length < 3) throw errorApp("entrada", "MOTIVO_REQUERIDO");
  const ahora = d.reloj();
  try {
    return await d.db.transaction(async (tx) => {
      const [pedido] = await tx.select().from(ventaPedidos).where(eq(ventaPedidos.id, pedidoId)).for("update");
      if (!pedido) throw errorApp("no_encontrado");
      if (pedido.pagoEstado !== "pagado") throw errorApp("conflicto", "PEDIDO_NO_PAGADO");

      const id = d.gen.uuid();
      await tx.insert(ventaReembolsos).values({
        id,
        pedidoId: pedido.id,
        motivo: motivoLimpio,
        estado: "solicitado",
        creadoEn: ahora,
      });
      return { id, codigo: pedido.codigo };
    });
  } catch (err) {
    if (esViolacionUnica(err)) throw errorApp("conflicto", "YA_EXISTE_REEMBOLSO_SOLICITADO");
    throw err;
  }
}

/** El dueño inicia el reembolso desde el panel, aunque el cliente no lo haya pedido por el chat. */
export async function iniciarReembolso(d: Deps, admin: Actor, pedidoId: string, motivo: string) {
  exigir(admin, "resolver_reembolso");
  return solicitarReembolso(d, pedidoId, motivo);
}

export type DecisionReembolso =
  | { readonly accion: "aprobar"; readonly entregasIds: readonly string[]; readonly montoCentavos: number; readonly nota?: string }
  | { readonly accion: "rechazar"; readonly nota?: string };

export async function resolverReembolso(
  d: Deps,
  admin: Actor,
  reembolsoId: string,
  decision: DecisionReembolso,
): Promise<{ id: string; estado: "aprobado" | "rechazado"; pagoEstado: string }> {
  exigir(admin, "resolver_reembolso");
  const ahora = d.reloj();
  const notaLimpia = decision.nota?.trim().slice(0, 500) || null;

  return d.db.transaction(async (tx) => {
    const [reem] = await tx.select().from(ventaReembolsos).where(eq(ventaReembolsos.id, reembolsoId)).for("update");
    if (!reem) throw errorApp("no_encontrado");
    if (reem.estado !== "solicitado") throw errorApp("conflicto", "REEMBOLSO_YA_RESUELTO");

    const [pedido] = await tx.select().from(ventaPedidos).where(eq(ventaPedidos.id, reem.pedidoId)).for("update");
    if (!pedido) throw errorApp("no_encontrado");

    if (decision.accion === "rechazar") {
      await tx.update(ventaReembolsos)
        .set({ estado: "rechazado", resueltoPor: admin.id, resueltoEn: ahora, nota: notaLimpia })
        .where(eq(ventaReembolsos.id, reem.id));

      await encolarAvisoAgente(tx, d, {
        tipo: "devolucion_rechazada",
        pedidoCodigo: pedido.codigo,
        clienteId: pedido.clienteId,
        datos: notaLimpia ? { motivo: notaLimpia } : {},
      }, ahora);

      await registrar(tx, {
        actorId: admin.id,
        actorRol: admin.rol,
        accion: "venta.reembolso_rechazado",
        objetoTipo: "venta_reembolso",
        objetoId: reem.id,
        antes: { estado: "solicitado" },
        despues: { estado: "rechazado", pedido_id: pedido.id, ...(notaLimpia ? { nota: notaLimpia } : {}) },
      }, ahora);

      return { id: reem.id, estado: "rechazado", pagoEstado: pedido.pagoEstado };
    }

    // Aprobar reembolso (parcial o total)
    if (pedido.pagoEstado !== "pagado") throw errorApp("conflicto", "PEDIDO_NO_PAGADO");
    if (!Number.isInteger(decision.montoCentavos) || decision.montoCentavos <= 0) {
      throw errorApp("entrada", "MONTO_INVALIDO");
    }
    const idsUnicos = [...new Set(decision.entregasIds)];
    if (idsUnicos.length === 0) throw errorApp("entrada", "ENTREGAS_REQUERIDAS");

    const movs = await tx.select().from(ventaMovimientos).where(eq(ventaMovimientos.pedidoId, pedido.id));
    const saldoCobrado = movs.reduce((s, m) => s + m.montoCentavos, 0);
    if (decision.montoCentavos > saldoCobrado) {
      throw errorApp("conflicto", "MONTO_EXCEDE_COBRADO");
    }

    const entregas = await tx.select().from(ventaEntregas)
      .where(and(eq(ventaEntregas.pedidoId, pedido.id), inArray(ventaEntregas.id, idsUnicos)))
      .for("update");
    if (entregas.length !== idsUnicos.length) throw errorApp("entrada", "ENTREGA_INVALIDA");

    const esTotal = decision.montoCentavos === saldoCobrado;
    if (esTotal) {
      const vivas = await tx.select({ id: ventaEntregas.id }).from(ventaEntregas)
        .where(and(eq(ventaEntregas.pedidoId, pedido.id), ne(ventaEntregas.estado, "anulada")));
      if (vivas.length > idsUnicos.length) throw errorApp("conflicto", "Si devuelves todo el dinero, marca todos los accesos para revocarlos");
    }

    const depsTx: Deps = { ...d, db: tx as unknown as Db };
    for (const ent of entregas) {
      const tEnt = transicionarEntregaVenta(ent.estado, "anulada");
      if (!tEnt.ok) throw errorDeDominio(tEnt.error);
      await cambiarEstadoConcesion(depsTx, admin, ent.concesionId, "revocar", notaLimpia ?? reem.motivo);
      await tx.update(ventaEntregas)
        .set({ estado: "anulada", secretoCifrado: null })
        .where(eq(ventaEntregas.id, ent.id));
      await tx.insert(ventaReembolsoEntregas).values({ reembolsoId: reem.id, entregaId: ent.id });
    }

    await tx.insert(ventaMovimientos).values({
      tipo: "reembolso",
      pedidoId: pedido.id,
      montoCentavos: -decision.montoCentavos,
      metodo: "manual",
      registradoPor: admin.id,
      nota: notaLimpia,
      en: ahora,
    });

    await tx.update(ventaReembolsos)
      .set({ estado: "aprobado", montoCentavos: decision.montoCentavos, resueltoPor: admin.id, resueltoEn: ahora, nota: notaLimpia })
      .where(eq(ventaReembolsos.id, reem.id));

    let nuevoPagoEstado: EstadoPagoVenta = pedido.pagoEstado;
    if (esTotal) {
      const tPago = transicionarPagoVenta(pedido.pagoEstado, "reembolsado");
      if (!tPago.ok) throw errorDeDominio(tPago.error);
      nuevoPagoEstado = tPago.valor;
      await tx.update(ventaPedidos).set({ pagoEstado: nuevoPagoEstado }).where(eq(ventaPedidos.id, pedido.id));
    }

    await encolarAvisoAgente(tx, d, {
      tipo: "devolucion_aprobada",
      pedidoCodigo: pedido.codigo,
      clienteId: pedido.clienteId,
      datos: { montoBs: decision.montoCentavos / 100, parcial: !esTotal, ...(notaLimpia ? { nota: notaLimpia } : {}) },
    }, ahora);

    await registrar(tx, {
      actorId: admin.id,
      actorRol: admin.rol,
      accion: "venta.reembolso_aprobado",
      objetoTipo: "venta_reembolso",
      objetoId: reem.id,
      antes: { estado: "solicitado", pago_estado: pedido.pagoEstado },
      despues: {
        estado: "aprobado",
        pago_estado: nuevoPagoEstado,
        pedido_id: pedido.id,
        monto_centavos: decision.montoCentavos,
        entregas_anuladas: idsUnicos.length,
      },
    }, ahora);

    return { id: reem.id, estado: "aprobado", pagoEstado: nuevoPagoEstado };
  });
}
