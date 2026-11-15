import { describe, expect, test } from "vitest";
import {
  EventoSchema, TIPOS_EVENTO, CrearProductoSchema, ValidarRespuestaSchema, ReclamosAccesoSchema,
  ErrorApp, errorApp, aRespuestaError, ERRORES, AsignarProductoSchema,
} from "../src/index.ts";

const hash = "a".repeat(64);
const uuid = "11111111-1111-4111-8111-111111111111";
const base = { idempotency_key: "evt-12345678", emitido_en: "2026-11-15T12:00:00Z" };

describe("eventos del outbox", () => {
  test("tipos de evento: los 4 acordados + pin_regenerado (fase 2) + apikey_emitida (fase 5)", () => {
    expect([...TIPOS_EVENTO]).toEqual(["credencial.emitida", "concesion.suspendida", "concesion.reactivada", "concesion.revocada", "credencial.pin_regenerado", "producto.apikey_emitida"]);
  });

  test("credencial.emitida válida", () => {
    const r = EventoSchema.safeParse({
      ...base, tipo: "credencial.emitida",
      carga: { concesion_id: uuid, producto_slug: "microcurso", producto_origen: "https://m.test/entrar", hash_token: hash, hash_pin: hash, vence: null, ttl_token_segundos: 900 },
    });
    expect(r.success).toBe(true);
  });

  test("rechaza token o PIN en claro en lugar de hash", () => {
    const r = EventoSchema.safeParse({
      ...base, tipo: "credencial.emitida",
      carga: { concesion_id: uuid, producto_slug: "microcurso", producto_origen: "https://m.test/entrar", hash_token: "token-en-claro", hash_pin: "123456", vence: null, ttl_token_segundos: 900 },
    });
    expect(r.success).toBe(false);
  });

  test("rechaza ttl fuera de 60..86400", () => {
    for (const ttl of [59, 86_401]) {
      const r = EventoSchema.safeParse({
        ...base, tipo: "credencial.emitida",
        carga: { concesion_id: uuid, producto_slug: "microcurso", producto_origen: "https://m.test/entrar", hash_token: hash, hash_pin: hash, vence: null, ttl_token_segundos: ttl },
      });
      expect(r.success).toBe(false);
    }
  });

  test.each(["concesion.suspendida", "concesion.reactivada", "concesion.revocada"] as const)("%s válido y tipo desconocido rechazado", (tipo) => {
    expect(EventoSchema.safeParse({ ...base, tipo, carga: { concesion_id: uuid, actor_id: "adm" } }).success).toBe(true);
    expect(EventoSchema.safeParse({ ...base, tipo: "concesion.borrada", carga: { concesion_id: uuid, actor_id: "adm" } }).success).toBe(false);
  });
});

describe("API", () => {
  test("producto: vitalicia por defecto, ttl por defecto 900", () => {
    const p = CrearProductoSchema.parse({ slug: "microcurso", nombre: "Microcurso", tipo: "curso", origen: "https://x.test" });
    expect(p.vigencia).toEqual({ tipo: "vitalicia" });
    expect(p.ttl_token_segundos).toBe(900);
    expect(p.modo_validacion).toBe("jwt");
  });
  test("producto: slug inválido y ttl fuera de rango", () => {
    expect(CrearProductoSchema.safeParse({ slug: "Mi Curso", nombre: "x", tipo: "curso", origen: "https://x.test" }).success).toBe(false);
    expect(CrearProductoSchema.safeParse({ slug: "ok", nombre: "ok", tipo: "curso", origen: "https://x.test", ttl_token_segundos: 30 }).success).toBe(false);
  });
  test("asignación: cupo negativo rechazado", () => {
    expect(AsignarProductoSchema.safeParse({ producto_id: uuid, vendedor_id: uuid, cupo_total: -1 }).success).toBe(false);
  });
  test("validar: respuesta inválida no lleva sub", () => {
    expect(ValidarRespuestaSchema.safeParse({ valido: false, motivo: "revocado" }).success).toBe(true);
    expect(ValidarRespuestaSchema.safeParse({ valido: true }).success).toBe(false);
  });
  test("reclamos del token exigen iss, aud, sub opaco, exp y jti", () => {
    const ok = { iss: "https://acceso.test", aud: "microcurso", sub: uuid, iat: 1, exp: 2, jti: "x".repeat(22) };
    expect(ReclamosAccesoSchema.safeParse(ok).success).toBe(true);
    for (const k of ["iss", "aud", "sub", "exp", "jti"] as const) {
      const { [k]: _quitado, ...resto } = ok;
      expect(ReclamosAccesoSchema.safeParse(resto).success, k).toBe(false);
    }
  });
});

describe("errores unificados", () => {
  test("ErrorApp produce cuerpo con código (y mensaje si lo hay)", () => {
    expect(new ErrorApp("x", 418).cuerpo()).toEqual({ error: "x" });
    expect(errorApp("sin_permiso", "no").cuerpo()).toEqual({ error: "sin_permiso", mensaje: "no" });
    expect(errorApp("cupo_agotado").estado).toBe(ERRORES.cupo_agotado);
  });
  test("un error desconocido es 500 'interno' sin filtrar detalles", () => {
    const r = aRespuestaError(new Error("password=secreto en la consulta SQL"));
    expect(r).toEqual({ estado: 500, cuerpo: { error: "interno" } });
  });
});
