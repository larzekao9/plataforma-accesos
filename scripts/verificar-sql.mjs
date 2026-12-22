// Verifica migraciones y aislamiento por roles con PGlite (dependencia propia del workspace).
// Uso: pnpm run verificar:sql
import { readFileSync } from "node:fs";
import { join } from "node:path";
const { PGlite } = await import("@electric-sql/pglite");
const raiz = join(import.meta.dirname, "..");
const db = new PGlite();
const sql = (p) => readFileSync(join(raiz, p), "utf8");
for (const f of ["gestion/migraciones/0000_roles.sql","gestion/migraciones/0001_gestion.sql","gestion/migraciones/0002_staff_e_idempotencia.sql","gestion/migraciones/0003_producto_pin.sql","gestion/migraciones/0004_limites_ritmo.sql","gestion/migraciones/0005_ventas.sql","gestion/migraciones/0006_en_vivo.sql","validador/migraciones/0001_validacion.sql","validador/migraciones/0002_validador_fase3.sql","validador/migraciones/0003_limites_ritmo.sql","gestion/migraciones/9999_grants.sql"]) {
  await db.exec(sql(f)); console.log("OK aplicado", f);
}
const bad = async (nombre, q) => { try { await db.query(q); console.log("FALLA (debía rechazar):", nombre); process.exitCode=1; } catch(e){ console.log("OK rechazado:", nombre, "->", e.message.slice(0,70)); } };
const prod = (await db.query(`INSERT INTO gestion.productos(slug,nombre,tipo,modo_validacion,origen) VALUES('microcurso','Microcurso','curso','jwt','https://x') RETURNING id`)).rows[0].id;
const ven = (await db.query(`INSERT INTO gestion.vendedores(usuario,nombre,hash_clave) VALUES('v1','Ven','h') RETURNING id`)).rows[0].id;
const asg = (await db.query(`INSERT INTO gestion.asignaciones(producto_id,vendedor_id,cupo_total,otorgada_por) VALUES($1,$2,2,'admin') RETURNING id`,[prod,ven])).rows[0].id;
let n=0;
for (let i=0;i<4;i++){ const r=await db.query(`UPDATE gestion.asignaciones SET cupo_usado=cupo_usado+1 WHERE id=$1 AND estado='ACTIVA' AND (vence IS NULL OR vence>now()) AND cupo_usado<cupo_total RETURNING id`,[asg]); n+=r.rows.length; }
console.log(n===2?"OK":"FALLA","emisiones atómicas permitidas:",n,"(cupo 2, 4 intentos)");
await bad("cupo_usado > cupo_total", `UPDATE gestion.asignaciones SET cupo_usado=5 WHERE id='${asg}'`);
await bad("segunda asignación viva mismo producto/vendedor", `INSERT INTO gestion.asignaciones(producto_id,vendedor_id,cupo_total,otorgada_por) VALUES('${prod}','${ven}',1,'a')`);
await bad("vigencia dias sin dias", `INSERT INTO gestion.productos(slug,nombre,tipo,modo_validacion,origen,vigencia_tipo) VALUES('z','z','html','jwt','u','dias')`);
await bad("vitalicia con dias", `INSERT INTO gestion.productos(slug,nombre,tipo,modo_validacion,origen,vigencia_tipo,vigencia_dias) VALUES('z2','z','html','jwt','u','vitalicia',5)`);
await db.query(`INSERT INTO gestion.auditoria(actor_id,actor_rol,accion,objeto_tipo,objeto_id,hash_prev,hash) VALUES('admin','administrador','asignar','asignacion','${asg}','0','h1')`);
await bad("UPDATE auditoria", `UPDATE gestion.auditoria SET accion='x'`);
await bad("DELETE auditoria", `DELETE FROM gestion.auditoria`);
await db.query(`INSERT INTO gestion.outbox(tipo,carga,idempotency_key) VALUES('credencial.emitida','{}','k1')`);
await bad("outbox idempotency duplicada", `INSERT INTO gestion.outbox(tipo,carga,idempotency_key) VALUES('credencial.emitida','{}','k1')`);
await db.query(`INSERT INTO validacion.claves_firma(kid,algoritmo,publica,privada_cifrada) VALUES('k1','EdDSA','{}','x')`);
await bad("dos claves ACTIVAS", `INSERT INTO validacion.claves_firma(kid,algoritmo,publica,privada_cifrada) VALUES('k2','EdDSA','{}','x')`);
// aislamiento por roles
await db.exec(`SET ROLE rol_validador`);
await bad("validador lee gestion", `SELECT * FROM gestion.productos`);
await db.query(`SELECT * FROM validacion.credenciales`); console.log("OK validador lee su esquema");
await db.exec(`RESET ROLE; SET ROLE rol_gestion`);
await bad("gestion lee validacion", `SELECT * FROM validacion.credenciales`);
await db.query(`SELECT * FROM gestion.productos`); console.log("OK gestion lee su esquema");
await bad("gestion UPDATE auditoria (permiso)", `UPDATE gestion.auditoria SET accion='x'`);
