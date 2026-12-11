// Prepara un entorno de DEMOSTRACIÓN local (idempotente): administrador, vendedor, producto, llave del producto y cupo.
// Requiere la base local en marcha (`pnpm run db:local`). NO necesita los servidores levantados.
//   pnpm run demo:preparar
// Muestra la llave del producto UNA vez (guárdala en el entorno de microcurso / del producto de ejemplo).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadEnvFile } from "node:process";
import { eq } from "drizzle-orm";
import { crearAdministrador, crearProducto, crearVendedor, asignarProducto, regenerarApiKey } from "../gestion/src/casos-uso/index.ts";
import { leerConfig } from "../gestion/src/config/index.ts";
import { crearDb, leerConfigConexion } from "../gestion/src/datos/conexion.ts";
import { administradores, asignaciones, productos, vendedores } from "../gestion/src/datos/esquema.ts";
import { generadorSeguro } from "../gestion/src/seguridad/aleatorio.ts";

const RAIZ = join(import.meta.dirname, "..");
loadEnvFile(join(RAIZ, "gestion", ".env.local"));

// Datos fijos de la DEMO (solo para tu máquina). Cámbialos si quieres.
const ADMIN = { usuario: "demo-admin", nombre: "Administrador de la demo", clave: "Demo-admin-2026!" };
const VENDEDOR = { usuario: "demo-vendedor", nombre: "Vendedor de la demo", clave: "Demo-vendedor-2026!" };
const PRODUCTO = { slug: "microcurso-local", nombre: "Microcurso (demo local)", origen: process.env.DEMO_PRODUCTO_ORIGEN ?? "http://localhost:3000/acceso/callback" };
const CUPO = 30;

const { db, cerrar } = crearDb(leerConfigConexion());
const d = { db, config: leerConfig(), reloj: () => new Date(), gen: generadorSeguro };
try {
  let admin = (await db.select().from(administradores).where(eq(administradores.usuario, ADMIN.usuario)))[0];
  if (!admin) admin = { ...(await crearAdministrador(d, ADMIN)), usuario: ADMIN.usuario } as never;
  const actor = { id: admin!.id, rol: "administrador" as const };

  let vend = (await db.select().from(vendedores).where(eq(vendedores.usuario, VENDEDOR.usuario)))[0];
  if (!vend) vend = (await crearVendedor(d, actor, VENDEDOR)) as never;

  let llave: string;
  let prod = (await db.select().from(productos).where(eq(productos.slug, PRODUCTO.slug)))[0];
  if (!prod) {
    const creado = await crearProducto(d, actor, { ...PRODUCTO, tipo: "curso", ttl_token_segundos: 60 }); // token de 60 s: la renovación se ve en un minuto
    prod = creado; llave = creado.apiKey;
  } else {
    llave = (await regenerarApiKey(d, actor, prod.id)).apiKey; // el producto ya existía: se entrega una llave nueva (la anterior queda revocada)
  }

  const yaAsignado = (await db.select().from(asignaciones).where(eq(asignaciones.productoId, prod.id))).some((a) => a.vendedorId === vend!.id && a.estado !== "RETIRADA");
  if (!yaAsignado) await asignarProducto(d, actor, { producto_id: prod.id, vendedor_id: vend!.id, cupo_total: CUPO });

  // Archivos locales (ignorados por git) con la llave lista para pegar
  mkdirSync(join(RAIZ, ".data"), { recursive: true });
  const envMicrocurso = [
    "# Pega esto al FINAL de microcurso/.env.local y reinicia microcurso (pnpm run dev):",
    "ACCESO_MODO=ambos",
    "PLATAFORMA_VALIDADOR_URL=http://localhost:3001",
    "PLATAFORMA_ISSUER=http://localhost:3001",
    `PLATAFORMA_PRODUCTO_SLUG=${PRODUCTO.slug}`,
    `PLATAFORMA_API_KEY=${llave}`,
  ].join("\n") + "\n";
  writeFileSync(join(RAIZ, ".data", "demo-microcurso.env.txt"), envMicrocurso, { mode: 0o600 });
  writeFileSync(join(RAIZ, "sdk", ".env.local"), [
    "VALIDADOR_URL=http://localhost:3001", "VALIDADOR_ISSUER=http://localhost:3001", `PRODUCTO_SLUG=${PRODUCTO.slug}`, `PRODUCTO_API_KEY=${llave}`, "PORT=4000",
  ].join("\n") + "\n", { mode: 0o600 });

  console.log(`
════════════════════════ DEMO LISTA ════════════════════════
 Panel (gestion):   http://localhost:3100
   administrador →  ${ADMIN.usuario} / ${ADMIN.clave}
   vendedor      →  ${VENDEDOR.usuario} / ${VENDEDOR.clave}
 Producto:          ${PRODUCTO.slug}  (token de 60 s, entra por ${PRODUCTO.origen})
 Cupo del vendedor: ${CUPO}

 Llave del producto (se muestra UNA vez; también quedó en sdk/.env.local):
   ${llave}

 Para conectar microcurso: abre .data/demo-microcurso.env.txt y pega esas líneas
 al final de microcurso/.env.local.
════════════════════════════════════════════════════════════
`);
} finally {
  await cerrar();
}
