import { errorApp } from "@plataforma/contratos";
import { eq } from "drizzle-orm";
import { administradores, intentosLogin, vendedores } from "../datos/esquema.ts";
import { bloqueadoHasta, estaBloqueado, type Actor, type Rol } from "../dominio/index.ts";
import { HASH_SENUELO, verificarClave } from "../seguridad/clave.ts";
import { firmarSesion, leerSesion } from "../seguridad/sesion.ts";
import type { Deps } from "./comun.ts";

/**
 * Login del personal. Respuesta idéntica para usuario inexistente y clave errónea (y se verifica contra un
 * hash señuelo para que el tiempo tampoco delate si el usuario existe). Bloqueo progresivo por usuario.
 */
export async function iniciarSesion(d: Deps, entrada: { usuario: string; clave: string }): Promise<{ token: string; actor: Actor; nombre: string }> {
  const ahora = d.reloj();
  const usuario = entrada.usuario.trim();

  const [intento] = await d.db.select().from(intentosLogin).where(eq(intentosLogin.usuario, usuario));
  if (intento && estaBloqueado(intento.bloqueadoHasta, ahora)) {
    const minutos = Math.ceil((intento.bloqueadoHasta!.getTime() - ahora.getTime()) / 60_000);
    throw errorApp("bloqueado", `Vuelve a probar en ${minutos} minuto(s)`);
  }

  const [adm] = await d.db.select().from(administradores).where(eq(administradores.usuario, usuario));
  const [ven] = adm ? [undefined] : await d.db.select().from(vendedores).where(eq(vendedores.usuario, usuario));
  const cuenta = adm ? { ...adm, rol: "administrador" as Rol } : ven ? { ...ven, rol: "vendedor" as Rol } : null;

  const claveOk = await verificarClave(entrada.clave, cuenta?.hashClave ?? HASH_SENUELO);
  if (!cuenta || !claveOk || cuenta.estado !== "ACTIVO") {
    const fallos = (intento?.fallosSeguidos ?? 0) + 1;
    const valores = { fallosSeguidos: fallos, bloqueadoHasta: bloqueadoHasta(fallos, ahora), actualizadoEn: ahora };
    await d.db.insert(intentosLogin).values({ usuario, ...valores }).onConflictDoUpdate({ target: intentosLogin.usuario, set: valores });
    throw errorApp("credenciales");
  }

  if (intento) await d.db.delete(intentosLogin).where(eq(intentosLogin.usuario, usuario));
  const actor: Actor = { id: cuenta.id, rol: cuenta.rol };
  return { token: await firmarSesion({ sub: actor.id, rol: actor.rol }, d.config.sesionSecreto, ahora), actor, nombre: cuenta.nombre };
}

/** Valida el token de sesión Y que la cuenta siga ACTIVA (suspender a un vendedor lo saca en la siguiente petición). */
export async function actorDeSesion(d: Deps, token: string | undefined): Promise<Actor | null> {
  if (!token) return null;
  const s = await leerSesion(token, d.config.sesionSecreto, d.reloj());
  if (!s) return null;
  const tabla = s.rol === "administrador" ? administradores : vendedores;
  const [c] = await d.db.select({ id: tabla.id, estado: tabla.estado }).from(tabla).where(eq(tabla.id, s.sub));
  return c && c.estado === "ACTIVO" ? { id: c.id, rol: s.rol } : null;
}
