import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { eq } from "drizzle-orm";
import { ErrorApp } from "@plataforma/contratos";
import { verificarCadena } from "../src/auditoria/cadena.ts";
import {
  aprobarComprobante, cancelarPedidosVencidos, crearPedidoVenta, crearProducto,
  guardarConfigVentas, guardarFichaProducto, guardarPolitica, guardarQrVentas,
  limpiarSecretos, listarConversacionesLocal, rechazarComprobante, registrarComprobanteVenta, reponerAcceso,
  resolverReembolso, solicitarReembolso,
} from "../src/casos-uso/index.ts";
import {
  auditoria, avisosAgente, concesiones, conversacionesCanal, ventaComprobantes, ventaEntregas, ventaMovimientos, ventaPedidos,
} from "../src/datos/esquema.ts";
import {
  horarioATexto, horarioVacio, puedeModificarOCancelar, todasEntregasEnviadas,
  transicionarEntregaVenta, transicionarPagoVenta, transicionarPedidoVenta, validarDatosComprobante, validarHorario,
} from "../src/dominio/index.ts";
import { descifrar } from "../src/seguridad/datos-personales.ts";
import { crearEntorno, type Entorno } from "./ayudas.ts";

let e: Entorno;
let prodSlug = "";
let prodId = "";

const codigoErr = async (p: Promise<unknown>): Promise<string> => {
  try { await p; } catch (x) { if (x instanceof ErrorApp) return x.codigo + (x.mensaje ? `:${x.mensaje}` : ""); throw x; }
  return "OK";
};

beforeAll(async () => {
  e = await crearEntorno();
  const p = await crearProducto(e.d, e.admin, {
    slug: "tarjeta-3d",
    nombre: "Tarjeta Navideña 3D",
    tipo: "html",
    origen: "https://tarjetas.test",
    pin_en: "producto",
    url_enlace: "https://tarjetas.test/acceso",
  });
  prodSlug = p.slug;
  prodId = p.id;
  await guardarConfigVentas(e.d, e.admin, { nombre: "Kaxor", rubro: "Productos digitales" });
  await guardarQrVentas(e.d, e.admin, {
    titular: "Kaxor Digital",
    cuenta: "10001234",
    banco: "Banco Prueba",
    clave: "qr/0123456789abcdef0123456789abcdef.png",
    mime: "image/png",
    vigenteHasta: "2027-12-31",
  });
  await guardarFichaProducto(e.d, e.admin, prodId, {
    precioCentavos: 2500,
    descripcion: "Tarjeta interactiva 3D personalizable",
    demoUrl: "https://tarjetas.test/demo",
    publicado: true,
    maxPorPedido: 20,
  });
  await guardarPolitica(e.d, e.admin, {
    titulo: "Reembolsos",
    texto: "Se aprueba reembolso si el acceso no fue usado.",
    estado: "publicada",
  });
});

afterAll(async () => { await e.cerrar(); });

describe("dominio puro de ventas", () => {
  test("el destinatario vale con los apellidos primero o al final, pero no si es otra persona", () => {
    const hoy = new Date("2026-12-22T15:00:00Z");
    const ok = (destinatario: string) => validarDatosComprobante(
      { montoBs: 20, nroOperacion: "1", fechaOperacion: "2026-12-22", destinatario },
      { totalCentavos: 2000, titularEsperado: "PEREZ ROJAS ANA MARIA", operacionNueva: true, pedidoCreadoEn: hoy, ahora: hoy },
    ).validaciones.destinatario_ok;
    expect([ok("Ana María Pérez Rojas"), ok("Ana Perez")]).toEqual([true, true]);
    expect([ok("Ana Maria Lopez"), ok("Perez Rojas Juan")]).toEqual([false, false]);
  });

  test("un comprobante de hoy no sale como «fecha anterior», aunque llegue con hora o de noche en Bolivia", () => {
    const p = { totalCentavos: 5000, titularEsperado: "Kaxor Digital", operacionNueva: true };
    const datos = { montoBs: 50, nroOperacion: "1", destinatario: "Kaxor Digital" };
    const noche = new Date("2026-12-23T02:30:00Z"); // 22 de diciembre, 22:30 en Bolivia
    for (const fechaOperacion of ["2026-12-22", "2026-12-22T00:00:00+00:00"]) {
      expect(validarDatosComprobante({ ...datos, fechaOperacion }, { ...p, pedidoCreadoEn: noche, ahora: noche }).alertas).toEqual([]);
    }
    for (const fechaOperacion of ["2026-12-21", "2026-12-23"]) {
      expect(validarDatosComprobante({ ...datos, fechaOperacion }, { ...p, pedidoCreadoEn: noche, ahora: noche }).validaciones.fecha_ok).toBe(false);
    }
  });

  test("transiciones de pedido, pago y entrega", () => {
    expect(transicionarPedidoVenta("creado", "confirmado").ok).toBe(true);
    expect(transicionarPedidoVenta("confirmado", "cancelado").ok).toBe(false);
    expect(transicionarPagoVenta("pendiente", "por_validar").ok).toBe(true);
    expect(transicionarPagoVenta("pendiente", "pagado").ok).toBe(false);
    expect(transicionarEntregaVenta("lista", "enviada").ok).toBe(true);
    expect(transicionarEntregaVenta("enviada", "lista").ok).toBe(false);
    expect(puedeModificarOCancelar("creado", "pendiente")).toBe(true);
    expect(puedeModificarOCancelar("creado", "por_validar")).toBe(false);
    expect(todasEntregasEnviadas(["enviada", "recibida", "anulada"])).toBe(true);
    expect(todasEntregasEnviadas(["enviada", "lista"])).toBe(false);
  });

  test("horario: validación y texto legible", () => {
    const h = horarioVacio();
    h.lunes = [{ desde: "09:00", hasta: "12:00" }, { desde: "14:00", hasta: "18:00" }];
    h.martes = [{ desde: "09:00", hasta: "12:00" }, { desde: "14:00", hasta: "18:00" }];
    expect(validarHorario(h)).toBeNull();
    expect(horarioATexto(h)).toContain("Lunes y Martes 9:00 a 12:00 y 14:00 a 18:00");
    h.lunes = [{ desde: "09:00", hasta: "15:00" }, { desde: "14:00", hasta: "18:00" }];
    expect(validarHorario(h)).toContain("solapan");
  });
});

describe("casos de uso de ventas (F1)", () => {
  test("aprobar 3 unidades crea 3 accesos, 3 entregas cifradas, 1 ingreso y ningún PIN en auditoría ni avisos", async () => {
    const ped = await crearPedidoVenta(e.d, {
      resourceId: "wa:cliente-a",
      nombre: "Ana",
      items: [{ productoSlug: prodSlug, cantidad: 3 }],
    });
    expect(ped.totalCentavos).toBe(7500);

    // La lista de chats dice en qué quedó su pedido.
    const [fila] = await e.db.select().from(ventaPedidos).where(eq(ventaPedidos.id, ped.id));
    await e.db.insert(conversacionesCanal).values({ conversacionId: "chat-ana", clienteId: fila!.clienteId, estado: "agente", ultimoAutor: "agente", vistaPrevia: "", ultimoEn: e.d.reloj() });
    const situacion = async () => (await listarConversacionesLocal(e.d, e.admin)).find((c) => c.id === "chat-ana")?.pedido;
    expect(await situacion()).toEqual({ codigo: ped.codigo, totalCentavos: 7500, situacion: "por_pagar" });

    const reg = await registrarComprobanteVenta(e.d, {
      resourceId: "wa:cliente-a",
      pedidoCodigo: ped.codigo,
      claveArchivo: "comprobantes/11111111111111111111111111111111.png",
      mime: "image/png",
      sha256: "sha-comp-1",
      datosLeidos: { montoBs: 75, nroOperacion: "OP-1001", destinatario: "Kaxor Digital", fechaOperacion: e.d.reloj().toISOString().slice(0, 10) },
    });
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    expect((await situacion())?.situacion).toBe("por_revisar");

    const ap = await aprobarComprobante(e.d, e.admin, reg.valor.comprobanteId);
    expect(ap.unidades).toBe(3);
    expect((await situacion())?.situacion).toBe("pagado");
    expect(ap.entregasIds).toHaveLength(3);

    const entregas = await e.db.select().from(ventaEntregas).where(eq(ventaEntregas.pedidoId, ped.id));
    expect(entregas).toHaveLength(3);
    const secretos = entregas.map((en) => JSON.parse(descifrar(e.d.config.claveDatos, en.secretoCifrado!)) as { enlace: string; pin: string });
    for (const s of secretos) {
      expect(s.enlace).toMatch(/^https:\/\/tarjetas\.test\/acceso\/[A-Za-z0-9_-]{43}$/);
      expect(s.pin).toMatch(/^\d{6}$/);
    }

    const movs = await e.db.select().from(ventaMovimientos).where(eq(ventaMovimientos.pedidoId, ped.id));
    expect(movs).toHaveLength(1);
    expect(movs[0]!.tipo).toBe("venta");
    expect(movs[0]!.montoCentavos).toBe(7500);

    // Ningún PIN ni enlace aparece en auditoría ni en avisos_agente
    const aud = await e.db.select().from(auditoria);
    const avisos = await e.db.select().from(avisosAgente);
    const textoSensible = JSON.stringify(aud) + JSON.stringify(avisos);
    for (const s of secretos) {
      expect(textoSensible).not.toContain(s.pin);
      expect(textoSensible).not.toContain(s.enlace);
    }
    expect((await verificarCadena(e.db)).ok).toBe(true);
  });

  test("dos aprobaciones a la vez crean los accesos una sola vez", async () => {
    const ped = await crearPedidoVenta(e.d, {
      resourceId: "wa:cliente-b",
      nombre: "Beto",
      items: [{ productoSlug: prodSlug, cantidad: 2 }],
    });
    const reg = await registrarComprobanteVenta(e.d, {
      resourceId: "wa:cliente-b",
      pedidoCodigo: ped.codigo,
      claveArchivo: "comprobantes/22222222222222222222222222222222.png",
      mime: "image/png",
      sha256: "sha-comp-2",
      datosLeidos: { montoBs: 50, nroOperacion: "OP-1002", destinatario: "Kaxor Digital", fechaOperacion: e.d.reloj().toISOString().slice(0, 10) },
    });
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;

    const [r1, r2] = await Promise.allSettled([
      aprobarComprobante(e.d, e.admin, reg.valor.comprobanteId),
      aprobarComprobante(e.d, e.admin, reg.valor.comprobanteId),
    ]);
    const okCount = [r1, r2].filter((r) => r.status === "fulfilled").length;
    const errCount = [r1, r2].filter((r) => r.status === "rejected").length;
    expect(okCount).toBe(1);
    expect(errCount).toBe(1);

    const entregas = await e.db.select().from(ventaEntregas).where(eq(ventaEntregas.pedidoId, ped.id));
    expect(entregas).toHaveLength(2);
    const movs = await e.db.select().from(ventaMovimientos).where(eq(ventaMovimientos.pedidoId, ped.id));
    expect(movs).toHaveLength(1);
  });

  test("si falla la segunda unidad, se deshace toda la aprobación (rollback completo)", async () => {
    const ped = await crearPedidoVenta(e.d, {
      resourceId: "wa:cliente-c",
      nombre: "Carla",
      items: [{ productoSlug: prodSlug, cantidad: 3 }],
    });
    const reg = await registrarComprobanteVenta(e.d, {
      resourceId: "wa:cliente-c",
      pedidoCodigo: ped.codigo,
      claveArchivo: "comprobantes/33333333333333333333333333333333.png",
      mime: "image/png",
      sha256: "sha-comp-3",
      datosLeidos: { montoBs: 75, nroOperacion: "OP-1003", destinatario: "Kaxor Digital", fechaOperacion: e.d.reloj().toISOString().slice(0, 10) },
    });
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;

    const concesionesAntes = (await e.db.select().from(concesiones)).length;
    let llamadas = 0;
    const dFallando = {
      ...e.d,
      gen: {
        ...e.d.gen,
        token: () => {
          llamadas++;
          if (llamadas === 2) throw new Error("fallo simulado en segunda unidad");
          return e.d.gen.token();
        },
      },
    };

    await expect(aprobarComprobante(dFallando, e.admin, reg.valor.comprobanteId)).rejects.toThrow("fallo simulado");

    expect((await e.db.select().from(concesiones)).length).toBe(concesionesAntes);
    expect(await e.db.select().from(ventaEntregas).where(eq(ventaEntregas.pedidoId, ped.id))).toHaveLength(0);
    expect(await e.db.select().from(ventaMovimientos).where(eq(ventaMovimientos.pedidoId, ped.id))).toHaveLength(0);
    const [pDespues] = await e.db.select().from(ventaPedidos).where(eq(ventaPedidos.id, ped.id));
    expect(pDespues!.pagoEstado).toBe("por_validar");
    const [cDespues] = await e.db.select().from(ventaComprobantes).where(eq(ventaComprobantes.id, reg.valor.comprobanteId));
    expect(cDespues!.estado).toBe("por_validar");
  });

  test("operación repetida rechaza aprobación con conflicto claro", async () => {
    const ped = await crearPedidoVenta(e.d, {
      resourceId: "wa:cliente-d",
      nombre: "Diego",
      items: [{ productoSlug: prodSlug, cantidad: 1 }],
    });
    const reg = await registrarComprobanteVenta(e.d, {
      resourceId: "wa:cliente-d",
      pedidoCodigo: ped.codigo,
      claveArchivo: "comprobantes/44444444444444444444444444444444.png",
      mime: "image/png",
      sha256: "sha-comp-4",
      datosLeidos: { montoBs: 25, nroOperacion: "OP-1001", destinatario: "Kaxor Digital", fechaOperacion: e.d.reloj().toISOString().slice(0, 10) },
    });
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    expect(reg.valor.validaciones.operacion_nueva).toBe(false);

    expect(await codigoErr(aprobarComprobante(e.d, e.admin, reg.valor.comprobanteId)))
      .toBe("conflicto:Esa operación ya se usó en otro pedido");
  });

  test("reembolso parcial y total: revoca accesos elegidos, no supera lo cobrado y actualiza estado", async () => {
    const ped = await crearPedidoVenta(e.d, {
      resourceId: "wa:cliente-e",
      nombre: "Elena",
      items: [{ productoSlug: prodSlug, cantidad: 2 }],
    });
    const reg = await registrarComprobanteVenta(e.d, {
      resourceId: "wa:cliente-e",
      pedidoCodigo: ped.codigo,
      claveArchivo: "comprobantes/55555555555555555555555555555555.png",
      mime: "image/png",
      sha256: "sha-comp-5",
      datosLeidos: { montoBs: 50, nroOperacion: "OP-1005", destinatario: "Kaxor Digital", fechaOperacion: e.d.reloj().toISOString().slice(0, 10) },
    });
    if (!reg.ok) throw new Error("registro falló");
    const ap = await aprobarComprobante(e.d, e.admin, reg.valor.comprobanteId);

    // Reembolso parcial de 1 unidad (25 Bs)
    const sol1 = await solicitarReembolso(e.d, ped.id, "Solo necesito una tarjeta");
    const res1 = await resolverReembolso(e.d, e.admin, sol1.id, {
      accion: "aprobar",
      entregasIds: [ap.entregasIds[0]!],
      montoCentavos: 2500,
      nota: "Transferencia #901",
    });
    expect(res1.pagoEstado).toBe("pagado");

    // Reembolso que supera saldo restante (quedan 2500) -> conflicto
    const sol2 = await solicitarReembolso(e.d, ped.id, "Quiero devolver la otra");
    expect(await codigoErr(resolverReembolso(e.d, e.admin, sol2.id, {
      accion: "aprobar",
      entregasIds: [ap.entregasIds[1]!],
      montoCentavos: 3000,
    }))).toBe("conflicto:MONTO_EXCEDE_COBRADO");

    // Reembolso total del saldo restante (2500) -> pasa a reembolsado
    const res2 = await resolverReembolso(e.d, e.admin, sol2.id, {
      accion: "aprobar",
      entregasIds: [ap.entregasIds[1]!],
      montoCentavos: 2500,
      nota: "Transferencia #902",
    });
    expect(res2.pagoEstado).toBe("reembolsado");

    const movs = await e.db.select().from(ventaMovimientos).where(eq(ventaMovimientos.pedidoId, ped.id));
    expect(movs.reduce((s, m) => s + m.montoCentavos, 0)).toBe(0);
  });

  test("rechazar comprobante, reponer acceso (enlace y PIN), limpiar secretos y cancelar pedidos vencidos", async () => {
    const ped = await crearPedidoVenta(e.d, {
      resourceId: "wa:cliente-f",
      nombre: "Fabio",
      items: [{ productoSlug: prodSlug, cantidad: 1 }],
    });
    const reg1 = await registrarComprobanteVenta(e.d, {
      resourceId: "wa:cliente-f",
      pedidoCodigo: ped.codigo,
      claveArchivo: "comprobantes/66666666666666666666666666666666.png",
      mime: "image/png",
      sha256: "sha-comp-6",
    });
    if (!reg1.ok) throw new Error("falló");
    await rechazarComprobante(e.d, e.admin, reg1.valor.comprobanteId, "Imagen borrosa");

    // Reenvío tras rechazo y aprobación
    const reg2 = await registrarComprobanteVenta(e.d, {
      resourceId: "wa:cliente-f",
      pedidoCodigo: ped.codigo,
      claveArchivo: "comprobantes/77777777777777777777777777777777.png",
      mime: "image/png",
      sha256: "sha-comp-7",
      datosLeidos: { montoBs: 25, nroOperacion: "OP-1007", destinatario: "Kaxor Digital", fechaOperacion: e.d.reloj().toISOString().slice(0, 10) },
    });
    if (!reg2.ok) throw new Error("falló");
    const ap = await aprobarComprobante(e.d, e.admin, reg2.valor.comprobanteId);

    // Reponer PIN y luego reponer enlace
    const repPin = await reponerAcceso(e.d, e.admin, ap.entregasIds[0]!, { tipo: "pin", motivo: "Olvidó PIN" });
    expect(repPin.soloPin).toBe(true);
    const repEnlace = await reponerAcceso(e.d, e.admin, repPin.nuevaEntregaId, { tipo: "enlace", motivo: "Perdió enlace" });
    expect(repEnlace.soloPin).toBe(false);

    // Cancelar pedido impago > 72h y limpiar secretos > 7d
    const pedViejo = await crearPedidoVenta(e.d, {
      resourceId: "wa:cliente-g",
      items: [{ productoSlug: prodSlug, cantidad: 1 }],
    });
    e.reloj.ahora = new Date(e.reloj.ahora.getTime() + 8 * 86_400_000);
    const canc = await cancelarPedidosVencidos(e.d);
    expect(canc.cancelados).toBeGreaterThanOrEqual(1);
    const [pv] = await e.db.select().from(ventaPedidos).where(eq(ventaPedidos.id, pedViejo.id));
    expect(pv!.pedidoEstado).toBe("cancelado");

    // Un acceso que aún no se pudo enviar conserva su secreto (si no, el cliente pagó y no lo recibe);
    // a los 30 días se borra igual.
    expect((await limpiarSecretos(e.d)).limpiados).toBe(0);
    e.reloj.ahora = new Date(e.reloj.ahora.getTime() + 23 * 86_400_000);
    expect((await limpiarSecretos(e.d)).limpiados).toBeGreaterThanOrEqual(1);
  });
});
