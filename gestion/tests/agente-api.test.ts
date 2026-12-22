import { createHash, createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  crearLogger, crearMetricas, ErrorAgenteSchema,
  SalidaAvisarConversacionSchema, SalidaBuscarProductosSchema, SalidaCancelarPedidoSchema,
  SalidaConfirmarEntregaSchema, SalidaConsultarOfertasSchema, SalidaConsultarPoliticasSchema,
  SalidaCotizarCarritoSchema, SalidaCrearPedidoSchema, SalidaEstadoDePedidoSchema,
  SalidaInformacionNegocioSchema, SalidaMediosDeProductoSchema, SalidaModificarPedidoSchema,
  SalidaPedirPersonaSchema, SalidaReclamarEntregaSchema, SalidaRegistrarComprobanteSchema,
  SalidaSolicitarDevolucionSchema,
} from "@plataforma/contratos";
import {
  aprobarComprobante, crearProducto, guardarConfigVentas, guardarFichaProducto,
  guardarPolitica, guardarQrVentas,
} from "../src/casos-uso/index.ts";
import { guardarArchivoVenta } from "../src/datos/archivos-ventas.ts";
import { ventaMedios } from "../src/datos/esquema.ts";
import { firmarAvisoAgente, procesarAvisosAgente } from "../src/publicador/avisos-agente.ts";
import { descifrar } from "../src/seguridad/datos-personales.ts";
import { crearLimitadorGestion } from "../src/web/limitador.ts";
import type { Contexto } from "../src/web/contexto.ts";
import { crearRutas } from "../src/web/rutas.ts";
import { CONFIG_PRUEBA, crearEntorno, type Entorno } from "./ayudas.ts";

// PNG mínimo válido de 1x1 píxel (bytes mágicos PNG reales)
const PNG_MIN = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const LLAVE_AGENTE = "llave-secreta-agente-prueba-12345";
const LLAVE_SHA = createHash("sha256").update(LLAVE_AGENTE).digest("hex");
const SECRETO_AVISOS = "secreto-hmac-avisos-prueba-1234567890";

let e: Entorno;
let dirArchivos = "";
let ctx: Contexto;
let rutas: ReturnType<typeof crearRutas>;
let medioId = "";

function peticionAgente(
  operacion: string,
  cuerpo: unknown,
  extraHeaders: Record<string, string> = {},
  conAuth = true,
) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(conAuth ? { authorization: `Bearer ${LLAVE_AGENTE}`, "x-tenant-id": "kaxor" } : {}),
    ...extraHeaders,
  };
  const req = new Request(`http://127.0.0.1:3100/api/agente/v1/${operacion}`, {
    method: "POST",
    headers,
    body: JSON.stringify(cuerpo),
  });
  return rutas.agente.operacion(req, { params: Promise.resolve({ operacion }) });
}

beforeAll(async () => {
  e = await crearEntorno();
  dirArchivos = mkdtempSync(join(tmpdir(), "ventas-f2-"));
  const config = {
    ...CONFIG_PRUEBA,
    agenteApiKeySha256: LLAVE_SHA,
    agenteUrl: "http://127.0.0.1:8100",
    agenteSecreto: SECRETO_AVISOS,
    ventasTenant: "kaxor",
    ventasArchivosDir: dirArchivos,
    urlPublicaGestion: "http://127.0.0.1:3100",
  };
  e.d = { ...e.d, config };
  ctx = {
    deps: e.d,
    log: crearLogger({ servicio: "gestion-test", salida: () => {} }),
    limitador: crearLimitadorGestion(e.db, CONFIG_PRUEBA.pinSecreto),
    metricas: crearMetricas("gestion-test"),
    cronSecreto: null,
    cookieSegura: false,
  };
  rutas = crearRutas(() => ctx);

  const prod = await crearProducto(e.d, e.admin, {
    slug: "tarjetas-navidenas",
    nombre: "Tarjeta de Navidad 3D",
    tipo: "html",
    origen: "https://tarjetas.test",
    pin_en: "producto",
    url_enlace: "https://tarjetas.test/acceso",
  });
  const qrGuardado = await guardarArchivoVenta(dirArchivos, "qr", PNG_MIN, "image/png");
  const medioGuardado = await guardarArchivoVenta(dirArchivos, "medios", PNG_MIN, "image/png");
  medioId = e.d.gen.uuid();
  await e.db.insert(ventaMedios).values({
    id: medioId,
    productoId: prod.id,
    tipo: "imagen",
    mime: "image/png",
    claveArchivo: medioGuardado.clave,
    bytes: medioGuardado.bytes,
    texto: "Vista previa navideña",
    orden: 1,
  });

  await guardarConfigVentas(e.d, e.admin, { nombre: "Kaxor Digital", rubro: "Tarjetas interactivas" });
  await guardarQrVentas(e.d, e.admin, {
    titular: "Kaxor Digital",
    cuenta: "123456",
    banco: "Banco Prueba",
    clave: qrGuardado.clave,
    mime: "image/png",
    vigenteHasta: "2027-12-31",
  });
  await guardarFichaProducto(e.d, e.admin, prod.id, {
    precioCentavos: 2500,
    descripcion: "Tarjeta navideña interactiva en 3D",
    demoUrl: "https://tarjetas.test/demo",
    publicado: true,
    maxPorPedido: 20,
  });
  await guardarPolitica(e.d, e.admin, {
    titulo: "Política de reembolsos",
    texto: "Reembolso total si el acceso no fue usado.",
    estado: "publicada",
  });
});

afterAll(async () => {
  await e.cerrar();
  if (dirArchivos) rmSync(dirArchivos, { recursive: true, force: true });
});

describe("API del agente (F2)", () => {
  test("sin AGENTE_API_KEY_SHA256 responde 404 sin id_peticion en el cuerpo", async () => {
    const rutasSinLlave = crearRutas(() => ({
      ...ctx,
      deps: { ...ctx.deps, config: { ...ctx.deps.config, agenteApiKeySha256: undefined } },
    }));
    const res = await rutasSinLlave.agente.operacion(
      new Request("http://127.0.0.1:3100/api/agente/v1/buscarProductos", { method: "POST", body: "{}" }),
      { params: Promise.resolve({ operacion: "buscarProductos" }) },
    );
    expect(res.status).toBe(404);
    expect(res.headers.get("x-request-id")).toBeTruthy();
    const body = await res.json();
    expect("id_peticion" in body).toBe(false);
    expect(ErrorAgenteSchema.parse(body).codigo).toBe("operacion_no_encontrada");
  });

  test("autenticación, tenant y operación desconocida devuelven formato estricto ErrorAgente", async () => {
    const r401 = await peticionAgente("buscarProductos", {}, {}, false);
    expect(r401.status).toBe(401);
    expect(ErrorAgenteSchema.parse(await r401.json()).codigo).toBe("no_autorizado");

    const r403 = await peticionAgente("buscarProductos", {}, { "x-tenant-id": "otro" });
    expect(r403.status).toBe(403);
    expect(ErrorAgenteSchema.parse(await r403.json()).codigo).toBe("tenant_invalido");

    const r404 = await peticionAgente("registrarDatosDelivery", {});
    expect(r404.status).toBe(404);
    expect(ErrorAgenteSchema.parse(await r404.json()).codigo).toBe("operacion_no_encontrada");
  });

  test("lecturas, medios públicos, flujo completo de compra, idempotencia y aislamiento entre clientes", async () => {
    // 1. buscarProductos, informacionNegocio, consultarPoliticas, consultarOfertas, mediosDeProducto
    const rProd = await peticionAgente("buscarProductos", {});
    expect(rProd.status).toBe(200);
    const prods = SalidaBuscarProductosSchema.parse(await rProd.json());
    expect(prods.productos).toHaveLength(1);
    expect(prods.productos[0]!.id).toBe("tarjetas-navidenas");
    expect(prods.productos[0]!.precio_bs).toBe(25);

    const rInfo = await peticionAgente("informacionNegocio", {});
    const info = SalidaInformacionNegocioSchema.parse(await rInfo.json());
    expect(info.delivery).toBe(false);
    expect(info.qr?.mime).toBe("image/png");

    const rPol = await peticionAgente("consultarPoliticas", { texto: "reembolso" });
    expect(SalidaConsultarPoliticasSchema.parse(await rPol.json()).hallazgos).toHaveLength(1);

    const rOf = await peticionAgente("consultarOfertas", {});
    expect(SalidaConsultarOfertasSchema.parse(await rOf.json()).ofertas).toEqual([]);

    const rMed = await peticionAgente("mediosDeProducto", { productoId: "tarjetas-navidenas" });
    const med = SalidaMediosDeProductoSchema.parse(await rMed.json());
    expect(med.medios).toHaveLength(1);
    expect(med.demoUrl).toBe("https://tarjetas.test/demo");

    // GET /api/publico/medios/:id
    const rPub = await rutas.publico.medio(
      new Request(`http://127.0.0.1:3100/api/publico/medios/${medioId}`),
      { params: Promise.resolve({ id: medioId }) },
    );
    expect(rPub.status).toBe(200);
    expect(rPub.headers.get("content-type")).toBe("image/png");

    // 2. cotizarCarrito
    const rCot = await peticionAgente("cotizarCarrito", {
      items: [{ productoId: "tarjetas-navidenas", cantidad: 2 }],
      entrega: "recojo",
    });
    expect(SalidaCotizarCarritoSchema.parse(await rCot.json()).total_bs).toBe(50);

    // 3. crearPedido + idempotencia (sin clave -> 400; misma clave -> replay; distinto cuerpo -> 409)
    const rSinClave = await peticionAgente("crearPedido", {
      resourceId: "wa:cliente-1",
      items: [{ productoId: "tarjetas-navidenas", cantidad: 2 }],
    });
    expect(rSinClave.status).toBe(400);
    expect(ErrorAgenteSchema.parse(await rSinClave.json()).codigo).toBe("idempotency_key_requerida");

    const cuerpoPedido = {
      resourceId: "wa:cliente-1",
      nombreCliente: "Lucía",
      items: [{ productoId: "tarjetas-navidenas", cantidad: 2 }],
    };
    const rPed1 = await peticionAgente("crearPedido", cuerpoPedido, { "idempotency-key": "msg-1:crear" });
    expect(rPed1.status).toBe(200);
    const ped1 = SalidaCrearPedidoSchema.parse(await rPed1.json());

    const rPedReplay = await peticionAgente("crearPedido", cuerpoPedido, { "idempotency-key": "msg-1:crear" });
    expect(rPedReplay.status).toBe(200);
    expect((await rPedReplay.json()).codigo).toBe(ped1.codigo);

    const rPedConflicto = await peticionAgente(
      "crearPedido",
      { ...cuerpoPedido, items: [{ productoId: "tarjetas-navidenas", cantidad: 3 }] },
      { "idempotency-key": "msg-1:crear" },
    );
    expect(rPedConflicto.status).toBe(409);
    expect(ErrorAgenteSchema.parse(await rPedConflicto.json()).codigo).toBe("idempotency_conflicto_parametros");

    // 4. Aislamiento: cliente B NO ve ni modifica ni cancela el pedido de cliente A
    const rAjenoEst = await peticionAgente("estadoDePedido", { resourceId: "wa:cliente-2", codigo: ped1.codigo });
    expect(rAjenoEst.status).toBe(404);
    expect(ErrorAgenteSchema.parse(await rAjenoEst.json()).codigo).toBe("pedido_no_existe");

    const rAjenoMod = await peticionAgente(
      "modificarPedido",
      { resourceId: "wa:cliente-2", codigo: ped1.codigo, cantidades: [{ productoId: "tarjetas-navidenas", cantidad: 1 }] },
      { "idempotency-key": "msg-ajeno:mod" },
    );
    expect(rAjenoMod.status).toBe(404);

    // 5. modificarPedido propio + estadoDePedido propio
    const rMod = await peticionAgente(
      "modificarPedido",
      { resourceId: "wa:cliente-1", codigo: ped1.codigo, cantidades: [{ productoId: "tarjetas-navidenas", cantidad: 2 }] },
      { "idempotency-key": "msg-2:mod" },
    );
    expect(SalidaModificarPedidoSchema.parse(await rMod.json()).ok).toBe(true);

    const rEst = await peticionAgente("estadoDePedido", { resourceId: "wa:cliente-1", codigo: ped1.codigo });
    expect(SalidaEstadoDePedidoSchema.parse(await rEst.json()).pedidos).toHaveLength(1);

    // 6. registrarComprobante + aprobarComprobante (humano) + reclamarEntrega + confirmarEntrega
    const rComp = await peticionAgente(
      "registrarComprobante",
      {
        resourceId: "wa:cliente-1",
        pedidoCodigo: ped1.codigo,
        imagenBase64: PNG_MIN.toString("base64"),
        datosLeidos: { montoBs: 50, nroOperacion: "OP-F2-1", destinatario: "Kaxor Digital", fechaOperacion: e.d.reloj().toISOString().slice(0, 10) },
      },
      { "idempotency-key": "msg-3:comp" },
    );
    const comp = SalidaRegistrarComprobanteSchema.parse(await rComp.json());
    await aprobarComprobante(e.d, e.admin, comp.comprobanteId);

    // Cliente ajeno no puede reclamar entregas
    const rRecAjeno = await peticionAgente("reclamarEntrega", { resourceId: "wa:cliente-2", pedidoCodigo: ped1.codigo });
    expect(rRecAjeno.status).toBe(404);

    const rRec = await peticionAgente("reclamarEntrega", { resourceId: "wa:cliente-1", pedidoCodigo: ped1.codigo });
    const rec = SalidaReclamarEntregaSchema.parse(await rRec.json());
    expect(rec.entregas).toHaveLength(2);

    // Confirmar las 2 entregas -> completa el pedido y limpia secreto al llegar "recibida"
    const rConf1 = await peticionAgente(
      "confirmarEntrega",
      { entregaId: rec.entregas[0]!.id, estado: "enviada", mensajeId: "wamid-1" },
      { "idempotency-key": "msg-4:conf1" },
    );
    expect(SalidaConfirmarEntregaSchema.parse(await rConf1.json()).pedidoCompletado).toBe(false);

    const rConf2 = await peticionAgente(
      "confirmarEntrega",
      { entregaId: rec.entregas[1]!.id, estado: "recibida", mensajeId: "wamid-2" },
      { "idempotency-key": "msg-5:conf2" },
    );
    expect(SalidaConfirmarEntregaSchema.parse(await rConf2.json()).pedidoCompletado).toBe(true);

    // La segunda entrega ya no tiene secreto al reclamar de nuevo
    const rRec2 = await peticionAgente("reclamarEntrega", { resourceId: "wa:cliente-1", pedidoCodigo: ped1.codigo });
    expect(SalidaReclamarEntregaSchema.parse(await rRec2.json()).entregas).toHaveLength(1);

    // 7. solicitarDevolucion, pedirPersona, avisarConversacion, cancelarPedido (sobre otro pedido)
    const rDev = await peticionAgente(
      "solicitarDevolucion",
      { resourceId: "wa:cliente-1", pedidoCodigo: ped1.codigo, motivo: "Cambio de idea" },
      { "idempotency-key": "msg-6:dev" },
    );
    expect(SalidaSolicitarDevolucionSchema.parse(await rDev.json()).ok).toBe(true);

    const rPer = await peticionAgente(
      "pedirPersona",
      { resourceId: "wa:cliente-1", resumen: "Consulta sobre tarjeta", pedidoCodigo: ped1.codigo },
      { "idempotency-key": "msg-7:per" },
    );
    expect(SalidaPedirPersonaSchema.parse(await rPer.json()).ok).toBe(true);

    const rConv = await peticionAgente(
      "avisarConversacion",
      {
        conversacionId: "conv-1",
        resourceId: "wa:cliente-1",
        estado: "agente",
        ultimoAutor: "cliente",
        vistaPrevia: "Hola",
        ultimoEn: e.d.reloj().toISOString(),
      },
      { "idempotency-key": "msg-8:conv" },
    );
    expect(SalidaAvisarConversacionSchema.parse(await rConv.json()).ok).toBe(true);

    const rPed2 = await peticionAgente(
      "crearPedido",
      { resourceId: "wa:cliente-2", items: [{ productoId: "tarjetas-navidenas", cantidad: 1 }] },
      { "idempotency-key": "msg-9:crear2" },
    );
    const ped2 = SalidaCrearPedidoSchema.parse(await rPed2.json());
    const rCanc = await peticionAgente(
      "cancelarPedido",
      { resourceId: "wa:cliente-2", codigo: ped2.codigo },
      { "idempotency-key": "msg-10:canc" },
    );
    expect(SalidaCancelarPedidoSchema.parse(await rCanc.json()).stockRestaurado).toBe(false);
  });

  test("procesarAvisosAgente firma con HMAC-SHA256 y entrega al agente", async () => {
    const recibidos: Array<{ headers: Record<string, string>; body: string }> = [];
    const res = await procesarAvisosAgente({
      db: e.db,
      agenteUrl: "http://127.0.0.1:8100",
      agenteSecreto: SECRETO_AVISOS,
      tenantId: "kaxor",
      descifrarCanal: (c) => descifrar(e.d.config.claveDatos, c),
      reloj: e.d.reloj,
      azar: () => 0.5,
      enviar: async (_url, init) => {
        recibidos.push({ headers: init.headers, body: init.body });
        return { status: 200 };
      },
    });
    expect(res.entregados).toBeGreaterThanOrEqual(1);
    for (const r of recibidos) {
      const ts = r.headers["X-Arm-Timestamp"]!;
      const esperada = `sha256=${createHmac("sha256", SECRETO_AVISOS).update(`${ts}.${r.body}`).digest("hex")}`;
      expect(r.headers["X-Arm-Signature"]).toBe(esperada);
      expect(firmarAvisoAgente(SECRETO_AVISOS, ts, r.body)).toBe(esperada);
      expect(r.headers["X-Arm-Delivery-Id"]).toMatch(/^evt_/);
    }
  });
});
