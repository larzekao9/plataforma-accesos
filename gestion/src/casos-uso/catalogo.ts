import { errorApp, hashApiKey, CrearProductoSchema, CrearVendedorSchema } from "@plataforma/contratos";
import { eq } from "drizzle-orm";
import type { z } from "zod";
import { registrar } from "../auditoria/cadena.ts";
import { administradores, productos, vendedores } from "../datos/esquema.ts";
import { calcularVencimiento, type Actor } from "../dominio/index.ts";
import { hashClave } from "../seguridad/clave.ts";
import { claveEvento, encolarEvento, esViolacionUnica, exigir, type Deps } from "./comun.ts";

export async function crearProducto(d: Deps, actor: Actor, entrada: z.input<typeof CrearProductoSchema>) {
  exigir(actor, "crear_producto");
  const e = CrearProductoSchema.parse(entrada);
  const ahora = d.reloj();
  const v = calcularVencimiento(e.vigencia, ahora); // valida los días
  if (!v.ok) throw errorApp("entrada", v.error);
  try {
    return await d.db.transaction(async (tx) => {
      const [p] = await tx.insert(productos).values({
        slug: e.slug, nombre: e.nombre, tipo: e.tipo, modoValidacion: e.modo_validacion, origen: e.origen,
        vigenciaTipo: e.vigencia.tipo, vigenciaDias: e.vigencia.tipo === "dias" ? e.vigencia.dias : null,
        ttlTokenSegundos: e.ttl_token_segundos, pinEn: e.pin_en, urlEnlace: e.pin_en === "producto" ? e.url_enlace!.replace(/\/+$/, "") : null,
      }).returning();
      await registrar(tx, {
        actorId: actor.id, actorRol: actor.rol, accion: "producto.creado", objetoTipo: "producto", objetoId: p!.id,
        despues: { slug: p!.slug, tipo: p!.tipo, vigencia: p!.vigenciaTipo, ttl_token_segundos: p!.ttlTokenSegundos },
      }, ahora);
      // REGISTRAR un producto = crearlo + entregarle su llave. La API key sale UNA vez (aquí); al validador viaja solo su hash.
      const apiKey = await emitirApiKey(d, tx, actor, p!.slug, p!.id, false, ahora);
      return { ...p!, apiKey };
    });
  } catch (err) {
    if (esViolacionUnica(err)) throw errorApp("conflicto", "slug_ocupado");
    throw err;
  }
}

type Tx = Parameters<Parameters<Deps["db"]["transaction"]>[0]>[0];

/** Genera la API key del producto, encola el evento con SOLO su hash y audita (sin la llave). Dentro de la transacción del llamador. */
async function emitirApiKey(d: Deps, tx: Tx, actor: Actor, slug: string, productoId: string, reemplaza: boolean, ahora: Date): Promise<string> {
  const apiKey = d.gen.apiKey();
  await encolarEvento(tx, {
    tipo: "producto.apikey_emitida", idempotency_key: claveEvento("producto.apikey_emitida", productoId, ahora, d.gen.sufijo()), emitido_en: ahora.toISOString(),
    carga: { producto_slug: slug, hash_api_key: hashApiKey(apiKey), reemplaza, actor_id: actor.id },
  }, null);
  await registrar(tx, {
    actorId: actor.id, actorRol: actor.rol, accion: reemplaza ? "producto.api_key_regenerada" : "producto.api_key_emitida", objetoTipo: "producto", objetoId: productoId,
  }, ahora);
  return apiKey;
}

/** Rotación de la llave de un producto: la anterior queda revocada en el validador cuando llega el evento. */
export async function regenerarApiKey(d: Deps, actor: Actor, productoId: string): Promise<{ productoId: string; apiKey: string }> {
  exigir(actor, "regenerar_api_key");
  const ahora = d.reloj();
  return d.db.transaction(async (tx) => {
    const [p] = await tx.select().from(productos).where(eq(productos.id, productoId));
    if (!p) throw errorApp("no_encontrado");
    return { productoId, apiKey: await emitirApiKey(d, tx, actor, p.slug, p.id, true, ahora) };
  });
}

async function usuarioLibre(d: Deps, usuario: string): Promise<boolean> {
  const [a, v] = await Promise.all([
    d.db.select({ id: administradores.id }).from(administradores).where(eq(administradores.usuario, usuario)),
    d.db.select({ id: vendedores.id }).from(vendedores).where(eq(vendedores.usuario, usuario)),
  ]);
  return a.length === 0 && v.length === 0;
}

export async function crearVendedor(d: Deps, actor: Actor, entrada: z.input<typeof CrearVendedorSchema>) {
  exigir(actor, "crear_vendedor");
  const e = CrearVendedorSchema.parse(entrada);
  if (!(await usuarioLibre(d, e.usuario))) throw errorApp("usuario_ocupado");
  const hash = await hashClave(e.clave, d.costoClave);
  const ahora = d.reloj();
  try {
    return await d.db.transaction(async (tx) => {
      const [v] = await tx.insert(vendedores).values({ usuario: e.usuario, nombre: e.nombre, hashClave: hash }).returning();
      await registrar(tx, {
        actorId: actor.id, actorRol: actor.rol, accion: "vendedor.creado", objetoTipo: "vendedor", objetoId: v!.id,
        despues: { usuario: v!.usuario, nombre: v!.nombre },
      }, ahora);
      return { id: v!.id, usuario: v!.usuario, nombre: v!.nombre, estado: v!.estado };
    });
  } catch (err) {
    if (esViolacionUnica(err)) throw errorApp("usuario_ocupado");
    throw err;
  }
}

/** Alta de administrador: solo por línea de comandos (`scripts/crear-administrador`), nunca por la API. */
export async function crearAdministrador(d: Deps, e: { usuario: string; nombre: string; clave: string }) {
  if (!(await usuarioLibre(d, e.usuario))) throw errorApp("usuario_ocupado");
  const hash = await hashClave(e.clave, d.costoClave);
  const ahora = d.reloj();
  return d.db.transaction(async (tx) => {
    const [a] = await tx.insert(administradores).values({ usuario: e.usuario, nombre: e.nombre, hashClave: hash }).returning();
    await registrar(tx, {
      actorId: "consola", actorRol: "sistema", accion: "administrador.creado", objetoTipo: "administrador", objetoId: a!.id,
      despues: { usuario: a!.usuario },
    }, ahora);
    return { id: a!.id, usuario: a!.usuario, nombre: a!.nombre };
  });
}
