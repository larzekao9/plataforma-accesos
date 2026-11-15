import { desc, eq, inArray, and, lt } from "drizzle-orm";
import { createLocalJWKSet, type CryptoKey, type JWK } from "jose";
import { clavesFirma } from "../datos/esquema.ts";
import { generarPar, importarPrivada, ALGORITMO } from "../seguridad/claves.ts";
import { esViolacionUnica, type Deps } from "./comun.ts";

/** Un token vive como máximo 86400 s (24 h); la clave que lo firmó sigue en el JWKS ese tiempo más un margen. */
export const GRACIA_RETIRO_SEGUNDOS = 86_400 + 600;

const cache = new Map<string, CryptoKey | Uint8Array>();

export interface ClaveParaFirmar { kid: string; clave: CryptoKey | Uint8Array }

/** Clave ACTIVA para firmar. Si no hay ninguna (primer arranque), se crea; el índice único evita dos activas. */
export async function claveActiva(d: Deps): Promise<ClaveParaFirmar> {
  let [fila] = await d.db.select().from(clavesFirma).where(eq(clavesFirma.estado, "ACTIVA"));
  if (!fila) {
    const par = await generarPar(d.config.claveMaestra);
    try {
      await d.db.insert(clavesFirma).values({ kid: par.kid, algoritmo: ALGORITMO, publica: par.publica, privadaCifrada: par.privadaCifrada, estado: "ACTIVA" });
    } catch (e) {
      if (!esViolacionUnica(e)) throw e; // otra instancia la creó a la vez
    }
    [fila] = await d.db.select().from(clavesFirma).where(eq(clavesFirma.estado, "ACTIVA"));
  }
  if (!fila) throw new Error("no hay clave de firma activa");
  let clave = cache.get(fila.kid + fila.privadaCifrada.slice(-12));
  if (!clave) {
    clave = await importarPrivada(d.config.claveMaestra, fila.kid, fila.privadaCifrada);
    cache.set(fila.kid + fila.privadaCifrada.slice(-12), clave);
  }
  return { kid: fila.kid, clave };
}

/** JWKS público: la clave ACTIVA y las RETIRANDO (aún pueden tener tokens vigentes). Nunca la privada. */
export async function jwks(d: Deps): Promise<{ keys: JWK[] }> {
  await claveActiva(d);
  const filas = await d.db.select().from(clavesFirma).where(inArray(clavesFirma.estado, ["ACTIVA", "RETIRANDO"])).orderBy(desc(clavesFirma.creadaEn));
  return { keys: filas.map((f) => f.publica as JWK) };
}

export const conjuntoLocal = async (d: Deps) => createLocalJWKSet(await jwks(d));

/** Rotación: la ACTIVA pasa a RETIRANDO y nace una nueva ACTIVA, en una sola transacción. */
export async function rotarClave(d: Deps): Promise<{ kid: string }> {
  const ahora = d.reloj();
  const par = await generarPar(d.config.claveMaestra);
  await d.db.transaction(async (tx) => {
    await tx.update(clavesFirma).set({ estado: "RETIRANDO", retirandoDesde: ahora }).where(eq(clavesFirma.estado, "ACTIVA"));
    await tx.insert(clavesFirma).values({ kid: par.kid, algoritmo: ALGORITMO, publica: par.publica, privadaCifrada: par.privadaCifrada, estado: "ACTIVA" });
  });
  return { kid: par.kid };
}

/** Las RETIRANDO cuyo último token ya venció pasan a RETIRADA y salen del JWKS. */
export async function retirarClavesViejas(d: Deps): Promise<number> {
  const limite = new Date(d.reloj().getTime() - GRACIA_RETIRO_SEGUNDOS * 1000);
  const r = await d.db.update(clavesFirma).set({ estado: "RETIRADA" })
    .where(and(eq(clavesFirma.estado, "RETIRANDO"), lt(clavesFirma.retirandoDesde, limite))).returning({ kid: clavesFirma.kid });
  return r.length;
}

/**
 * EMERGENCIA (clave privada comprometida): la clave sale del JWKS AL INSTANTE (RETIRADA) y, si era la activa, se crea una nueva.
 * Los tokens firmados con ella dejan de verificar en cuanto los SDK refrescan su JWKS (máx. 5 min con la caché por defecto);
 * los clientes tendrán que volver a entrar con su PIN.
 */
export async function retirarClaveYa(d: Deps, kid: string): Promise<{ existia: boolean; nuevaActiva: string | null }> {
  const [k] = await d.db.select().from(clavesFirma).where(eq(clavesFirma.kid, kid));
  if (!k) return { existia: false, nuevaActiva: null };
  const eraActiva = k.estado === "ACTIVA";
  await d.db.update(clavesFirma).set({ estado: "RETIRADA", retirandoDesde: d.reloj() }).where(eq(clavesFirma.kid, kid));
  cache.delete(kid + k.privadaCifrada.slice(-12));
  return { existia: true, nuevaActiva: eraActiva ? (await claveActiva(d)).kid : null };
}
