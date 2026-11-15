import { test } from "vitest";
import assert from "node:assert/strict";
import {
  emitir, reponerCupo, ajustarCupoTotal, suspender, reactivar, retirar, cupoDisponible,
  transicionar, permiteAcceso, calcularVencimiento, estaVencida, puede,
  type Asignacion, type Actor,
} from "../src/dominio/index.ts";

const AHORA = new Date("2026-11-15T12:00:00Z");
const base: Asignacion = {
  id: "a1", productoId: "p1", vendedorId: "v1", cupoTotal: 3, cupoUsado: 0, vence: null, estado: "ACTIVA",
};

test("emitir consume cupo y nunca lo sobrepasa", () => {
  let a = base;
  for (let i = 0; i < 3; i++) {
    const r = emitir(a, AHORA);
    assert.equal(r.ok, true);
    if (r.ok) a = r.valor;
  }
  assert.equal(a.cupoUsado, 3);
  assert.equal(cupoDisponible(a), 0);
  const extra = emitir(a, AHORA);
  assert.deepEqual(extra, { ok: false, error: "CUPO_AGOTADO" });
});

test("emitir no muta la asignación original", () => {
  emitir(base, AHORA);
  assert.equal(base.cupoUsado, 0);
});

test("asignación suspendida o retirada no permite emitir (pero solo eso)", () => {
  for (const estado of ["SUSPENDIDA", "RETIRADA"] as const) {
    assert.deepEqual(emitir({ ...base, estado }, AHORA), { ok: false, error: "ASIGNACION_NO_ACTIVA" });
  }
});

test("asignación vencida no permite emitir; sin vencimiento nunca vence", () => {
  const vencida = { ...base, vence: new Date("2026-11-01T00:00:00Z") };
  assert.deepEqual(emitir(vencida, AHORA), { ok: false, error: "ASIGNACION_VENCIDA" });
  assert.equal(emitir(base, AHORA).ok, true);
});

test("reponer cupo: solo lo usado, cantidad entera positiva", () => {
  const usada = { ...base, cupoUsado: 2 };
  const r = reponerCupo(usada, 1);
  assert.equal(r.ok && r.valor.cupoUsado, 1);
  assert.deepEqual(reponerCupo(usada, 3), { ok: false, error: "EXCEDE_USADO" });
  assert.deepEqual(reponerCupo(usada, 0), { ok: false, error: "CANTIDAD_INVALIDA" });
  assert.deepEqual(reponerCupo(usada, 1.5), { ok: false, error: "CANTIDAD_INVALIDA" });
});

test("ajustar cupo total no puede quedar por debajo de lo usado", () => {
  const usada = { ...base, cupoUsado: 2 };
  assert.deepEqual(ajustarCupoTotal(usada, 1), { ok: false, error: "MENOR_QUE_USADO" });
  assert.deepEqual(ajustarCupoTotal(usada, -1), { ok: false, error: "CUPO_INVALIDO" });
  const r = ajustarCupoTotal(usada, 10);
  assert.equal(r.ok && r.valor.cupoTotal, 10);
});

test("estados de asignación: suspender/reactivar/retirar (retirada es terminal)", () => {
  const s = suspender(base);
  assert.equal(s.ok && s.valor.estado, "SUSPENDIDA");
  assert.equal(suspender({ ...base, estado: "SUSPENDIDA" }).ok, false);
  const r = reactivar({ ...base, estado: "SUSPENDIDA" });
  assert.equal(r.ok && r.valor.estado, "ACTIVA");
  assert.equal(reactivar(base).ok, false);
  const t = retirar(base);
  assert.equal(t.ok && t.valor.estado, "RETIRADA");
  assert.equal(retirar({ ...base, estado: "RETIRADA" }).ok, false);
  assert.equal(reactivar({ ...base, estado: "RETIRADA" }).ok, false);
});

test("concesión: transiciones válidas e inválidas", () => {
  assert.deepEqual(transicionar("ACTIVANDO", "CONFIRMAR_ACTIVACION"), { ok: true, valor: "ACTIVA" });
  assert.deepEqual(transicionar("ACTIVA", "SUSPENDER"), { ok: true, valor: "SUSPENDIDA" });
  assert.deepEqual(transicionar("SUSPENDIDA", "REACTIVAR"), { ok: true, valor: "ACTIVA" });
  assert.deepEqual(transicionar("ACTIVA", "VENCER"), { ok: true, valor: "VENCIDA" });
  assert.deepEqual(transicionar("VENCIDA", "RENOVAR"), { ok: true, valor: "ACTIVA" });
  assert.deepEqual(transicionar("ACTIVANDO", "SUSPENDER"), { ok: false, error: "TRANSICION_INVALIDA" });
  assert.deepEqual(transicionar("ACTIVA", "CONFIRMAR_ACTIVACION"), { ok: false, error: "TRANSICION_INVALIDA" });
});

test("concesión revocada es terminal: ningún evento la saca de ahí", () => {
  for (const e of ["CONFIRMAR_ACTIVACION", "SUSPENDER", "REACTIVAR", "VENCER", "RENOVAR", "REVOCAR"] as const) {
    assert.equal(transicionar("REVOCADA", e).ok, false);
  }
});

test("solo una concesión ACTIVA permite acceso", () => {
  assert.equal(permiteAcceso("ACTIVA"), true);
  for (const e of ["ACTIVANDO", "SUSPENDIDA", "VENCIDA", "REVOCADA"] as const) assert.equal(permiteAcceso(e), false);
});

test("vigencia vitalicia (microcurso) no vence nunca; por días sí", () => {
  assert.deepEqual(calcularVencimiento({ tipo: "vitalicia" }, AHORA), { ok: true, valor: null });
  const r = calcularVencimiento({ tipo: "dias", dias: 30 }, AHORA);
  assert.equal(r.ok && r.valor?.toISOString(), "2026-12-15T12:00:00.000Z");
  assert.deepEqual(calcularVencimiento({ tipo: "dias", dias: 0 }, AHORA), { ok: false, error: "DIAS_INVALIDOS" });
  assert.equal(estaVencida(null, new Date("2999-01-01")), false);
  assert.equal(estaVencida(new Date("2026-11-15T12:00:00Z"), AHORA), true);
});

test("permisos: el administrador puede todo", () => {
  const admin: Actor = { id: "adm", rol: "administrador" };
  for (const a of ["crear_producto", "reponer_cupo", "revocar_concesion", "emitir_concesion", "suspender_concesion"] as const) {
    assert.equal(puede(admin, a), true);
  }
});

test("permisos: el vendedor solo emite sobre SU asignación", () => {
  const v: Actor = { id: "v1", rol: "vendedor" };
  assert.equal(puede(v, "emitir_concesion", { asignacionVendedorId: "v1" }), true);
  assert.equal(puede(v, "emitir_concesion", { asignacionVendedorId: "v2" }), false);
  assert.equal(puede(v, "emitir_concesion"), false);
});

test("permisos: el vendedor solo suspende / regenera PIN de lo que él emitió", () => {
  const v: Actor = { id: "v1", rol: "vendedor" };
  assert.equal(puede(v, "suspender_concesion", { concesionEmitidaPor: "v1" }), true);
  assert.equal(puede(v, "suspender_concesion", { concesionEmitidaPor: "v2" }), false);
  assert.equal(puede(v, "regenerar_pin", { concesionEmitidaPor: "v1" }), true);
});

test("permisos: acciones de administrador están vedadas al vendedor aunque sea 'suyo'", () => {
  const v: Actor = { id: "v1", rol: "vendedor" };
  for (const a of ["crear_producto", "crear_vendedor", "asignar_producto", "ajustar_cupo", "reponer_cupo",
    "retirar_asignacion", "revocar_concesion", "reactivar_concesion", "ver_auditoria"] as const) {
    assert.equal(puede(v, a, { asignacionVendedorId: "v1", concesionEmitidaPor: "v1" }), false, a);
  }
});
