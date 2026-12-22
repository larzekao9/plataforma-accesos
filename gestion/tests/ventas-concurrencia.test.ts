import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { count, eq } from "drizzle-orm";
import { URL_POSTGRES_PRUEBA } from "../../herramientas/base-prueba.ts";
import {
  aprobarComprobante, crearPedidoVenta, crearProducto, guardarConfigVentas, guardarFichaProducto,
  guardarQrVentas, registrarComprobanteVenta,
} from "../src/casos-uso/index.ts";
import { concesiones, ventaEntregas, ventaMovimientos } from "../src/datos/esquema.ts";
import { crearEntorno, type Entorno } from "./ayudas.ts";

/** Dos personas (o un doble clic) aprobando el mismo pago: PGlite atiende de a una consulta y no lo prueba. */
describe.runIf(Boolean(URL_POSTGRES_PRUEBA))("aprobaciones simultáneas en Postgres real", () => {
  let e: Entorno;
  beforeAll(async () => { e = await crearEntorno(URL_POSTGRES_PRUEBA); });
  afterAll(async () => { await e.cerrar(); });

  test("10 aprobaciones a la vez: una sola gana, un ingreso y un acceso por unidad", async () => {
    const p = await crearProducto(e.d, e.admin, {
      slug: "tarjeta-3d", nombre: "Tarjeta", tipo: "html", origen: "https://tarjetas.test",
      pin_en: "producto", url_enlace: "https://tarjetas.test/acceso",
    });
    await guardarConfigVentas(e.d, e.admin, { nombre: "Kaxor", rubro: "Digital" });
    await guardarQrVentas(e.d, e.admin, {
      titular: "Kaxor", cuenta: "1", banco: "B", clave: "qr/0123456789abcdef0123456789abcdef.png",
      mime: "image/png", vigenteHasta: "2027-12-31",
    });
    await guardarFichaProducto(e.d, e.admin, p.id, {
      precioCentavos: 2500, descripcion: "Tarjeta", demoUrl: "https://tarjetas.test/demo", publicado: true, maxPorPedido: 20,
    });
    const pedido = await crearPedidoVenta(e.d, { resourceId: "wa:c", items: [{ productoSlug: p.slug, cantidad: 2 }] });
    const reg = await registrarComprobanteVenta(e.d, {
      resourceId: "wa:c", pedidoCodigo: pedido.codigo, sha256: "sha-x", mime: "image/png",
      claveArchivo: "comprobantes/11111111111111111111111111111111.png",
    });
    if (!reg.ok) throw new Error("no registró");
    const r = await Promise.allSettled(
      Array.from({ length: 10 }, () => aprobarComprobante(e.d, e.admin, reg.valor.comprobanteId)),
    );
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const [ent] = await e.db.select({ n: count() }).from(ventaEntregas);
    const [con] = await e.db.select({ n: count() }).from(concesiones);
    const mov = await e.db.select().from(ventaMovimientos).where(eq(ventaMovimientos.tipo, "venta"));
    expect([ent!.n, con!.n, mov.length, mov[0]!.montoCentavos]).toEqual([2, 2, 1, 5000]);
  });
});
