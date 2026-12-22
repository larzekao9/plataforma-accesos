import { errorApp } from "@plataforma/contratos";
import { and, asc, eq } from "drizzle-orm";
import { registrar } from "../../auditoria/cadena.ts";
import { productos, ventaConfig, ventaFichas, ventaPoliticas } from "../../datos/esquema.ts";
import {
  evaluarListoParaVender, horarioVacio, limpiarTextoVenta, qrEstaVigente, qrVencePronto,
  validarHorario, type Actor, type EstadoListoParaVender, type Horario,
} from "../../dominio/index.ts";
import { exigir, type Deps } from "../comun.ts";
import { encolarAvisoAgente } from "./comun.ts";

export async function leerConfigVentas(d: Deps) {
  const [cfg] = await d.db.select().from(ventaConfig).where(eq(ventaConfig.id, 1));
  return cfg ?? null;
}

export async function estadoListoParaVender(d: Deps): Promise<EstadoListoParaVender> {
  const ahora = d.reloj();
  const hoyIso = ahora.toISOString().slice(0, 10);
  const [cfg] = await d.db.select().from(ventaConfig).where(eq(ventaConfig.id, 1));
  const publicados = await d.db
    .select({ productoId: ventaFichas.productoId })
    .from(ventaFichas)
    .innerJoin(productos, eq(productos.id, ventaFichas.productoId))
    .where(and(eq(ventaFichas.publicado, true), eq(productos.estado, "ACTIVO")));
  const politicas = await d.db
    .select({ titulo: ventaPoliticas.titulo, texto: ventaPoliticas.texto })
    .from(ventaPoliticas)
    .where(eq(ventaPoliticas.estado, "publicada"));

  const tienePoliticaReembolso = politicas.some((p) =>
    /reembols|devoluci/i.test(`${p.titulo} ${p.texto}`),
  );
  const qrVigente = cfg ? qrEstaVigente({ clave: cfg.qrClave, titular: cfg.qrTitular, vigenteHasta: cfg.qrVigenteHasta }, hoyIso) : false;
  const qrPorVencer = cfg ? qrVencePronto(cfg.qrVigenteHasta, ahora) : false;

  return evaluarListoParaVender({
    nombre: cfg?.nombre ?? "",
    qrVigente,
    qrPorVencer,
    productosPublicados: publicados.length,
    tienePoliticaReembolso,
  });
}

export async function guardarConfigVentas(
  d: Deps,
  admin: Actor,
  datos: {
    readonly nombre: string;
    readonly rubro?: string;
    readonly descripcion?: string;
    readonly horario?: Horario | null;
    readonly ciudad?: string;
    readonly sitioWeb?: string;
    readonly trato?: "usted" | "tu";
  },
) {
  exigir(admin, "configurar_ventas");
  const nombre = limpiarTextoVenta(datos.nombre, 80);
  if (nombre.length < 2) throw errorApp("entrada", "NOMBRE_REQUERIDO");
  const horario = datos.horario ?? horarioVacio();
  const errHorario = validarHorario(horario);
  if (errHorario) throw errorApp("entrada", errHorario);
  const ahora = d.reloj();

  return d.db.transaction(async (tx) => {
    await tx.insert(ventaConfig).values({
      id: 1,
      nombre,
      rubro: limpiarTextoVenta(datos.rubro ?? "", 60),
      descripcion: limpiarTextoVenta(datos.descripcion ?? "", 400),
      horario,
      ciudad: limpiarTextoVenta(datos.ciudad ?? "", 80),
      sitioWeb: limpiarTextoVenta(datos.sitioWeb ?? "", 200),
      trato: datos.trato ?? "usted",
      actualizadoEn: ahora,
    }).onConflictDoUpdate({
      target: ventaConfig.id,
      set: {
        nombre,
        rubro: limpiarTextoVenta(datos.rubro ?? "", 60),
        descripcion: limpiarTextoVenta(datos.descripcion ?? "", 400),
        horario,
        ciudad: limpiarTextoVenta(datos.ciudad ?? "", 80),
        sitioWeb: limpiarTextoVenta(datos.sitioWeb ?? "", 200),
        trato: datos.trato ?? "usted",
        actualizadoEn: ahora,
      },
    });
    await encolarAvisoAgente(tx, d, { tipo: "tienda_actualizada" }, ahora);
    await registrar(tx, {
      actorId: admin.id, actorRol: admin.rol, accion: "venta.config_actualizada", objetoTipo: "venta_config", objetoId: "1",
    }, ahora);
    const [cfg] = await tx.select().from(ventaConfig).where(eq(ventaConfig.id, 1));
    return cfg!;
  });
}

export async function guardarQrVentas(
  d: Deps,
  admin: Actor,
  datos: { readonly titular: string; readonly cuenta: string; readonly banco: string; readonly clave: string; readonly mime: string; readonly vigenteHasta: string },
) {
  exigir(admin, "configurar_ventas");
  const ahora = d.reloj();
  const hoyIso = ahora.toISOString().slice(0, 10);
  const titular = limpiarTextoVenta(datos.titular, 120);
  if (!qrEstaVigente({ clave: datos.clave, titular, vigenteHasta: datos.vigenteHasta }, hoyIso)) {
    throw errorApp("entrada", "QR_INVALIDO_O_VENCIDO");
  }

  return d.db.transaction(async (tx) => {
    await tx.insert(ventaConfig).values({
      id: 1,
      qrTitular: titular,
      qrCuenta: limpiarTextoVenta(datos.cuenta, 60),
      qrBanco: limpiarTextoVenta(datos.banco, 80),
      qrClave: datos.clave,
      qrMime: datos.mime,
      qrVigenteHasta: datos.vigenteHasta,
      actualizadoEn: ahora,
    }).onConflictDoUpdate({
      target: ventaConfig.id,
      set: {
        qrTitular: titular,
        qrCuenta: limpiarTextoVenta(datos.cuenta, 60),
        qrBanco: limpiarTextoVenta(datos.banco, 80),
        qrClave: datos.clave,
        qrMime: datos.mime,
        qrVigenteHasta: datos.vigenteHasta,
        actualizadoEn: ahora,
      },
    });
    await encolarAvisoAgente(tx, d, { tipo: "tienda_actualizada" }, ahora);
    await registrar(tx, {
      actorId: admin.id, actorRol: admin.rol, accion: "venta.qr_actualizado", objetoTipo: "venta_config", objetoId: "1",
      despues: { vigente_hasta: datos.vigenteHasta },
    }, ahora);
  });
}

export async function guardarFichaProducto(
  d: Deps,
  admin: Actor,
  productoId: string,
  datos: { readonly precioCentavos: number; readonly descripcion: string; readonly demoUrl?: string | null; readonly publicado: boolean; readonly orden?: number; readonly maxPorPedido?: number },
) {
  exigir(admin, "configurar_ventas");
  if (!Number.isInteger(datos.precioCentavos) || datos.precioCentavos <= 0) throw errorApp("entrada", "PRECIO_INVALIDO");
  const maxPorPedido = datos.maxPorPedido ?? 20;
  if (!Number.isInteger(maxPorPedido) || maxPorPedido < 1 || maxPorPedido > 50) throw errorApp("entrada", "MAX_INVALIDO");
  const ahora = d.reloj();

  return d.db.transaction(async (tx) => {
    const [p] = await tx.select({ id: productos.id }).from(productos).where(eq(productos.id, productoId));
    if (!p) throw errorApp("no_encontrado");

    await tx.insert(ventaFichas).values({
      productoId,
      precioCentavos: datos.precioCentavos,
      descripcion: limpiarTextoVenta(datos.descripcion, 600),
      demoUrl: datos.demoUrl?.trim() || null,
      publicado: datos.publicado,
      orden: datos.orden ?? 0,
      maxPorPedido,
    }).onConflictDoUpdate({
      target: ventaFichas.productoId,
      set: {
        precioCentavos: datos.precioCentavos,
        descripcion: limpiarTextoVenta(datos.descripcion, 600),
        demoUrl: datos.demoUrl?.trim() || null,
        publicado: datos.publicado,
        orden: datos.orden ?? 0,
        maxPorPedido,
      },
    });
    await encolarAvisoAgente(tx, d, { tipo: "tienda_actualizada" }, ahora);
    await registrar(tx, {
      actorId: admin.id, actorRol: admin.rol, accion: "venta.ficha_guardada", objetoTipo: "producto", objetoId: productoId,
      despues: { precio_centavos: datos.precioCentavos, publicado: datos.publicado },
    }, ahora);
  });
}

export async function guardarPolitica(
  d: Deps,
  admin: Actor,
  datos: { readonly id?: number; readonly titulo: string; readonly texto: string; readonly estado: "borrador" | "publicada"; readonly orden?: number },
) {
  exigir(admin, "configurar_ventas");
  const titulo = limpiarTextoVenta(datos.titulo, 120);
  const texto = datos.texto.trim().slice(0, 2000);
  if (titulo.length < 2 || texto.length < 5) throw errorApp("entrada", "POLITICA_INVALIDA");
  const ahora = d.reloj();

  return d.db.transaction(async (tx) => {
    let id = datos.id;
    if (id) {
      const [act] = await tx.update(ventaPoliticas)
        .set({ titulo, texto, estado: datos.estado, orden: datos.orden ?? 0 })
        .where(eq(ventaPoliticas.id, id))
        .returning({ id: ventaPoliticas.id });
      if (!act) throw errorApp("no_encontrado");
    } else {
      const [nueva] = await tx.insert(ventaPoliticas)
        .values({ titulo, texto, estado: datos.estado, orden: datos.orden ?? 0 })
        .returning({ id: ventaPoliticas.id });
      id = nueva!.id;
    }
    await encolarAvisoAgente(tx, d, { tipo: "tienda_actualizada" }, ahora);
    await registrar(tx, {
      actorId: admin.id, actorRol: admin.rol, accion: "venta.politica_guardada", objetoTipo: "venta_politica", objetoId: String(id),
      despues: { estado: datos.estado },
    }, ahora);
    return { id };
  });
}

export async function listarPoliticasPublicadas(d: Deps) {
  return d.db.select().from(ventaPoliticas).where(eq(ventaPoliticas.estado, "publicada")).orderBy(asc(ventaPoliticas.orden), asc(ventaPoliticas.id));
}
