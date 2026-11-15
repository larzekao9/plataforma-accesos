import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { crearBasePglite, type BasePrueba } from "../herramientas/base-prueba.ts";

// Los roles impiden que gestion y validador se lean entre sí (esquemas y permisos de 9999_grants.sql).
let base: BasePrueba;
beforeAll(async () => { base = await crearBasePglite(); });
afterAll(async () => { await base.cerrar(); });

const como = async (rol: string, sql: string) => {
  await base.exec(`SET ROLE ${rol}`);
  try { return await base.query(sql); } finally { await base.exec("RESET ROLE"); }
};

describe("aislamiento por roles", () => {
  test("rol_gestion lee y escribe su esquema", async () => {
    await como("rol_gestion", "SELECT * FROM gestion.productos");
  });
  test("rol_validador lee y escribe su esquema", async () => {
    await como("rol_validador", "SELECT * FROM validacion.credenciales");
  });
  test("rol_gestion NO puede leer ni escribir en validacion", async () => {
    await expect(como("rol_gestion", "SELECT * FROM validacion.credenciales")).rejects.toThrow(/permission denied/i);
    await expect(como("rol_gestion", "INSERT INTO validacion.eventos_aplicados(idempotency_key,tipo) VALUES('x','y')")).rejects.toThrow(/permission denied/i);
  });
  test("rol_validador NO puede leer gestion (ni el outbox ni la auditoría)", async () => {
    for (const t of ["productos", "concesiones", "outbox", "auditoria", "vendedores"]) {
      await expect(como("rol_validador", `SELECT * FROM gestion.${t}`), t).rejects.toThrow(/permission denied/i);
    }
  });
  test("ni siquiera gestion puede modificar o borrar la auditoría", async () => {
    await expect(como("rol_gestion", "UPDATE gestion.auditoria SET accion = 'x'")).rejects.toThrow(/permission denied/i);
    await expect(como("rol_gestion", "DELETE FROM gestion.auditoria")).rejects.toThrow(/permission denied/i);
  });
});
