import { errorApp } from "@plataforma/contratos";
import { and, eq, ne } from "drizzle-orm";
import type { Ejecutor } from "./conexion.ts";
import { asignaciones, productos, vendedores } from "./esquema.ts";

/**
 * Cuenta interna de la que cuelgan los accesos que el administrador emite sin vendedor. No puede iniciar sesión
 * (SUSPENDIDO y sin hash válido) y no aparece en las listas de vendedores ni de asignaciones.
 */
export const USUARIO_DIRECTO = "__directo__";

/** Deja un cupo libre en la asignación interna del producto (la crea si falta) y devuelve su id. */
export async function reservarCupoDirecto(tx: Ejecutor, productoId: string, otorgadaPor: string): Promise<string> {
  const [p] = await tx.select({ id: productos.id }).from(productos).where(eq(productos.id, productoId));
  if (!p) throw errorApp("no_encontrado");
  await tx.insert(vendedores).values({ usuario: USUARIO_DIRECTO, nombre: "Administrador (directo)", hashClave: "sin-acceso", estado: "SUSPENDIDO" })
    .onConflictDoNothing();
  const [v] = await tx.select({ id: vendedores.id }).from(vendedores).where(eq(vendedores.usuario, USUARIO_DIRECTO));
  await tx.insert(asignaciones).values({ productoId, vendedorId: v!.id, cupoTotal: 0, otorgadaPor }).onConflictDoNothing();
  const [a] = await tx.select().from(asignaciones)
    .where(and(eq(asignaciones.productoId, productoId), eq(asignaciones.vendedorId, v!.id), ne(asignaciones.estado, "RETIRADA"))).for("update");
  await tx.update(asignaciones).set({ cupoTotal: a!.cupoUsado + 1 }).where(eq(asignaciones.id, a!.id));
  return a!.id;
}
