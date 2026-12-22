import { eq, sql } from "drizzle-orm";
import { sinSecretos, type Json } from "../../auditoria/cadena.ts";
import type { Ejecutor } from "../../datos/conexion.ts";
import { avisosAgente, ventaClientes } from "../../datos/esquema.ts";
import { cifrar, descifrar, indiceCiego } from "../../seguridad/datos-personales.ts";
import type { Deps } from "../comun.ts";

export type TipoAvisoAgente =
  | "pago_aprobado"
  | "pago_rechazado"
  | "pedido_cancelado"
  | "devolucion_aprobada"
  | "devolucion_rechazada"
  | "atencion_tomada"
  | "atencion_finalizada"
  | "tienda_actualizada"
  | "entrega_lista";

const CLAVES_SECRETO_AVISO = /^(enlace|pin|secreto|secreto_cifrado|token|clave)$/i;

function validarDatosAviso(v: Json | undefined, ruta = ""): void {
  sinSecretos(v, ruta);
  if (v === undefined || v === null || typeof v !== "object") return;
  if (Array.isArray(v)) return v.forEach((x, i) => validarDatosAviso(x, `${ruta}[${i}]`));
  for (const [k, x] of Object.entries(v)) {
    if (CLAVES_SECRETO_AVISO.test(k)) throw new Error(`aviso agente: el campo "${ruta}${k}" es un secreto y no puede encolarse`);
    validarDatosAviso(x, `${ruta}${k}.`);
  }
}

export async function encolarAvisoAgente(
  tx: Ejecutor,
  d: Deps,
  aviso: {
    readonly tipo: TipoAvisoAgente;
    readonly pedidoCodigo?: string | null;
    readonly clienteId?: string | null;
    readonly datos?: Record<string, Json>;
  },
  ahora: Date,
): Promise<string> {
  const datos = (aviso.datos ?? {}) as Record<string, Json>;
  validarDatosAviso(datos);
  const id = `evt_${d.gen.uuid()}`;
  await tx.insert(avisosAgente).values({
    id,
    tipo: aviso.tipo,
    pedidoCodigo: aviso.pedidoCodigo ?? null,
    clienteId: aviso.clienteId ?? null,
    datos,
    estado: "pendiente",
    intentos: 0,
    proximoIntento: ahora,
    creadoEn: ahora,
  });
  return id;
}

export async function siguienteCodigoPedido(tx: Ejecutor): Promise<string> {
  const r = await tx.execute(sql`SELECT nextval('gestion.venta_pedidos_seq')::integer AS n`);
  const filas = Array.isArray(r) ? r : (r as { rows: Array<{ n: number }> }).rows;
  const n = Number((filas[0] as { n: number }).n);
  return `P-${String(n).padStart(4, "0")}`;
}

export async function obtenerOcrearCliente(
  tx: Ejecutor,
  d: Deps,
  resourceId: string,
  nombre: string | null | undefined,
  ahora: Date,
): Promise<{ id: string; nombre: string | null }> {
  const indice = indiceCiego(d.config.claveIndice, resourceId);
  const [existente] = await tx.select().from(ventaClientes).where(eq(ventaClientes.canalIndice, indice)).for("update");
  const nombreLimpio = nombre?.trim() ? nombre.trim().slice(0, 120) : null;
  if (existente) {
    const nombreCifrado = nombreLimpio ? cifrar(d.config.claveDatos, nombreLimpio) : existente.nombreCifrado;
    await tx.update(ventaClientes).set({ ultimoEn: ahora, nombreCifrado }).where(eq(ventaClientes.id, existente.id));
    return { id: existente.id, nombre: nombreLimpio ?? (existente.nombreCifrado ? descifrar(d.config.claveDatos, existente.nombreCifrado) : null) };
  }
  const id = d.gen.uuid();
  await tx.insert(ventaClientes).values({
    id,
    canalIndice: indice,
    canalCifrado: cifrar(d.config.claveDatos, resourceId.trim()),
    nombreCifrado: nombreLimpio ? cifrar(d.config.claveDatos, nombreLimpio) : null,
    creadoEn: ahora,
    ultimoEn: ahora,
  });
  return { id, nombre: nombreLimpio };
}

export function descifrarOpcional(d: Deps, valor: string | null | undefined): string | null {
  if (!valor) return null;
  return descifrar(d.config.claveDatos, valor);
}
