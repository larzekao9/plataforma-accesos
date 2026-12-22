import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { eq } from "drizzle-orm";
import { ErrorApp, EventoSchema, hashPin, hashToken } from "@plataforma/contratos";
import { verificarCadena, registrar } from "../src/auditoria/cadena.ts";
import {
  ajustarCupo, asignarProducto, cambiarEstadoConcesion, confirmarActivacion, crearProducto, crearVendedor, claveEmision,
  emitirConcesion, regenerarPin, reponerCupoAsignacion, retirarAsignacion, suspenderAsignacion, reactivarAsignacion,
  listarConcesiones, listarAsignaciones, listarAuditoria, listarVendedores,
} from "../src/casos-uso/index.ts";
import { asignaciones, auditoria, concesiones, outbox } from "../src/datos/esquema.ts";
import { crearEntorno, escenario, tokenDe, CONFIG_PRUEBA, type Entorno } from "./ayudas.ts";

let e: Entorno;
beforeAll(async () => { e = await crearEntorno(); });
afterAll(async () => { await e.cerrar(); });

const codigo = async (p: Promise<unknown>): Promise<string> => {
  try { await p; } catch (x) { if (x instanceof ErrorApp) return x.codigo + (x.mensaje ? `:${x.mensaje}` : ""); throw x; }
  return "OK";
};
const concesion = async (id: string) => (await e.db.select().from(concesiones).where(eq(concesiones.id, id)))[0]!;
const asignacion = async (id: string) => (await e.db.select().from(asignaciones).where(eq(asignaciones.id, id)))[0]!;
const eventosDe = async (id: string) => (await e.db.select().from(outbox).where(eq(outbox.concesionId, id))).sort((a, b) => a.id - b.id);

describe("permisos del vendedor (puede())", () => {
  test("el vendedor no crea productos, vendedores ni asigna ni ajusta cupo", async () => {
    const { vendedor, a, p } = await escenario(e);
    expect(await codigo(crearProducto(e.d, vendedor, { slug: "x-1", nombre: "X", tipo: "html", origen: "https://x.test" }))).toBe("sin_permiso");
    expect(await codigo(crearVendedor(e.d, vendedor, { usuario: "zz", nombre: "ZZ", clave: "clave-larga-123" }))).toBe("sin_permiso");
    expect(await codigo(asignarProducto(e.d, vendedor, { producto_id: p.id, vendedor_id: vendedor.id, cupo_total: 5 }))).toBe("sin_permiso");
    expect(await codigo(ajustarCupo(e.d, vendedor, a.id, 99))).toBe("sin_permiso");
    expect(await codigo(reponerCupoAsignacion(e.d, vendedor, a.id, 1, "motivo"))).toBe("sin_permiso");
    expect(await codigo(retirarAsignacion(e.d, vendedor, a.id))).toBe("sin_permiso");
    expect(await codigo(listarAuditoria(e.d, vendedor))).toBe("sin_permiso");
    expect(await codigo(listarVendedores(e.d, vendedor))).toBe("sin_permiso");
  });

  test("el vendedor solo emite sobre SU asignación", async () => {
    const mia = await escenario(e);
    const otra = await escenario(e);
    expect(await codigo(emitirConcesion(e.d, mia.vendedor, { asignacion_id: otra.a.id }))).toBe("sin_permiso");
    expect(await codigo(emitirConcesion(e.d, mia.vendedor, { asignacion_id: mia.a.id }))).toBe("OK");
    expect((await asignacion(otra.a.id)).cupoUsado).toBe(0);
  });

  test("el vendedor solo ve y usa lo asignado a él", async () => {
    const x = await escenario(e), y = await escenario(e);
    await emitirConcesion(e.d, x.vendedor, { asignacion_id: x.a.id });
    await emitirConcesion(e.d, y.vendedor, { asignacion_id: y.a.id });
    const mias = await listarAsignaciones(e.d, x.vendedor);
    expect(mias.map((m) => m.id)).toEqual([x.a.id]);
    const susConcesiones = await listarConcesiones(e.d, x.vendedor);
    expect(susConcesiones.length).toBe(1);
    expect(susConcesiones.every((c) => c.vendedorId === x.vendedor.id)).toBe(true);
    expect(JSON.stringify(susConcesiones)).not.toMatch(/hash|cifrado/i);
  });

  test("el vendedor suspende y regenera PIN solo de lo que él emitió; nunca reactiva ni revoca", async () => {
    const s = await escenario(e);
    const otro = await escenario(e);
    const mia = await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    await confirmarActivacion(e.d, { concesion_id: mia.concesionId, evento_idempotency_key: claveEmision(mia.concesionId) });
    const ajena = await emitirConcesion(e.d, otro.vendedor, { asignacion_id: otro.a.id });
    await confirmarActivacion(e.d, { concesion_id: ajena.concesionId, evento_idempotency_key: claveEmision(ajena.concesionId) });

    expect(await codigo(cambiarEstadoConcesion(e.d, s.vendedor, ajena.concesionId, "suspender"))).toBe("sin_permiso");
    expect(await codigo(regenerarPin(e.d, s.vendedor, ajena.concesionId))).toBe("sin_permiso");
    expect(await codigo(cambiarEstadoConcesion(e.d, s.vendedor, mia.concesionId, "suspender", "mora"))).toBe("OK");
    expect(await codigo(cambiarEstadoConcesion(e.d, s.vendedor, mia.concesionId, "reactivar"))).toBe("sin_permiso");
    expect(await codigo(cambiarEstadoConcesion(e.d, s.vendedor, mia.concesionId, "revocar"))).toBe("sin_permiso");
    expect((await concesion(mia.concesionId)).estado).toBe("SUSPENDIDA");
    expect((await concesion(ajena.concesionId)).estado).toBe("ACTIVA");
  });

  test("el administrador puede suspender, reactivar y revocar cualquiera", async () => {
    const s = await escenario(e);
    const c = await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    await confirmarActivacion(e.d, { concesion_id: c.concesionId, evento_idempotency_key: claveEmision(c.concesionId) });
    for (const cual of ["suspender", "reactivar", "suspender", "revocar"] as const) {
      expect(await codigo(cambiarEstadoConcesion(e.d, e.admin, c.concesionId, cual))).toBe("OK");
    }
    expect((await concesion(c.concesionId)).estado).toBe("REVOCADA");
    expect(await codigo(cambiarEstadoConcesion(e.d, e.admin, c.concesionId, "reactivar"))).toBe("transicion_invalida");
  });
});

describe("emisión", () => {
  test("crea la concesión ACTIVANDO, consume cupo y devuelve link y PIN una sola vez", async () => {
    const s = await escenario(e, 2);
    const r = await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    expect(r.estado).toBe("ACTIVANDO");
    expect(r.enlace).toMatch(/^https:\/\/acceso\.test\/a\/[A-Za-z0-9_-]{43}$/);
    expect(r.pin).toMatch(/^\d{6}$/);
    expect(r.vence).toBeNull(); // producto vitalicia por defecto
    expect((await concesion(r.concesionId)).estado).toBe("ACTIVANDO");
    expect((await asignacion(s.a.id)).cupoUsado).toBe(1);
  });

  test("producto con vigencia por días: la concesión vence a los N días", async () => {
    const s = await escenario(e, 1, { vigencia: { tipo: "dias", dias: 30 } });
    const r = await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    expect(r.vence?.toISOString()).toBe("2026-12-15T12:00:00.000Z");
  });

  test("al outbox y a la auditoría solo llegan HASHES: ni token ni PIN en claro", async () => {
    const s = await escenario(e);
    const r = await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id, titular: { nombre: "Ana Pérez", contacto: "ana@x.com" } });
    const token = tokenDe(r.enlace);
    const [ev] = await eventosDe(r.concesionId);
    const evento = EventoSchema.parse(ev!.carga);
    expect(evento.tipo).toBe("credencial.emitida");
    if (evento.tipo !== "credencial.emitida") throw new Error();
    expect(evento.carga.hash_token).toBe(hashToken(token));
    expect(evento.carga.hash_pin).toBe(hashPin(CONFIG_PRUEBA.pinSecreto, r.concesionId, r.pin));
    expect(evento.carga.producto_slug).toBe(s.p.slug);
    expect(evento.carga.ttl_token_segundos).toBe(900);
    const volcado = JSON.stringify([await e.db.select().from(outbox), await e.db.select().from(auditoria), await e.db.select().from(concesiones)]);
    expect(volcado).not.toContain(token);
    expect(volcado).not.toContain(`"${r.pin}"`);
    expect(volcado).not.toContain("Ana Pérez"); // el titular va cifrado
    expect(volcado).not.toContain("ana@x.com");
  });

  test("sin cupo: CUPO_AGOTADO y nada cambia", async () => {
    const s = await escenario(e, 1);
    await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    const antes = (await e.db.select().from(outbox)).length;
    expect(await codigo(emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id }))).toBe("cupo_agotado");
    expect((await asignacion(s.a.id)).cupoUsado).toBe(1);
    expect((await e.db.select().from(outbox)).length).toBe(antes);
  });

  test("asignación suspendida o vencida: no se emite", async () => {
    const s = await escenario(e, 5);
    await suspenderAsignacion(e.d, e.admin, s.a.id);
    expect(await codigo(emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id }))).toBe("asignacion_no_activa");
    await reactivarAsignacion(e.d, e.admin, s.a.id);
    expect(await codigo(emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id }))).toBe("OK");
    const p = await crearProducto(e.d, e.admin, { slug: "venc-1", nombre: "Vencido", tipo: "html", origen: "https://v.test" });
    const a = await asignarProducto(e.d, e.admin, { producto_id: p.id, vendedor_id: s.v.id, cupo_total: 5, vence: "2026-11-01T00:00:00Z" });
    expect(await codigo(emitirConcesion(e.d, s.vendedor, { asignacion_id: a.id }))).toBe("asignacion_vencida");
  });

  test("idempotencia: reintentar con la misma clave no gasta cupo dos veces", async () => {
    const s = await escenario(e, 5);
    const clave = "reintento-abc-123";
    const primera = await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id, clave_idempotencia: clave });
    expect(await codigo(emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id, clave_idempotencia: clave }))).toBe(`ya_emitida:${primera.concesionId}`);
    expect((await asignacion(s.a.id)).cupoUsado).toBe(1);
  });

  test("producto pausado: no se emite", async () => {
    const s = await escenario(e, 5);
    await e.base.exec(`UPDATE gestion.productos SET estado = 'PAUSADO' WHERE id = '${s.p.id}'`);
    expect(await codigo(emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id }))).toBe("conflicto:PRODUCTO_NO_ACTIVO");
    expect((await asignacion(s.a.id)).cupoUsado).toBe(0);
  });
});

describe("quitar una asignación NO toca lo ya emitido (decisión 1)", () => {
  test("retirar y suspender la asignación solo impide emitir nuevos accesos", async () => {
    const s = await escenario(e, 5);
    const c = await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    await confirmarActivacion(e.d, { concesion_id: c.concesionId, evento_idempotency_key: claveEmision(c.concesionId) });
    const eventosAntes = (await eventosDe(c.concesionId)).length;

    await suspenderAsignacion(e.d, e.admin, s.a.id);
    await reactivarAsignacion(e.d, e.admin, s.a.id);
    await retirarAsignacion(e.d, e.admin, s.a.id);

    expect((await asignacion(s.a.id)).estado).toBe("RETIRADA");
    const despues = await concesion(c.concesionId);
    expect(despues.estado).toBe("ACTIVA");
    expect((await eventosDe(c.concesionId)).length).toBe(eventosAntes); // el validador no recibe ninguna suspensión
    expect(await codigo(emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id }))).toBe("asignacion_no_activa");
  });
});

describe("cupo: ajuste y reposición manual (decisión 2)", () => {
  test("revocar una concesión NO devuelve el cupo; el administrador lo repone a mano", async () => {
    const s = await escenario(e, 2);
    const c = await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    await cambiarEstadoConcesion(e.d, e.admin, c.concesionId, "revocar");
    expect((await asignacion(s.a.id)).cupoUsado).toBe(1);
    await reponerCupoAsignacion(e.d, e.admin, s.a.id, 1, "reembolso");
    expect((await asignacion(s.a.id)).cupoUsado).toBe(0);
    expect(await codigo(reponerCupoAsignacion(e.d, e.admin, s.a.id, 1, "otra vez"))).toBe("conflicto:EXCEDE_USADO");
  });
  test("no se puede ajustar el cupo por debajo de lo usado", async () => {
    const s = await escenario(e, 3);
    await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    expect(await codigo(ajustarCupo(e.d, e.admin, s.a.id, 1))).toBe("conflicto:MENOR_QUE_USADO");
    expect((await ajustarCupo(e.d, e.admin, s.a.id, 10)).cupoTotal).toBe(10);
  });
  test("una sola asignación viva por producto y vendedor", async () => {
    const s = await escenario(e);
    expect(await codigo(asignarProducto(e.d, e.admin, { producto_id: s.p.id, vendedor_id: s.v.id, cupo_total: 1 }))).toBe("conflicto:ASIGNACION_YA_EXISTE");
    await retirarAsignacion(e.d, e.admin, s.a.id);
    expect(await codigo(asignarProducto(e.d, e.admin, { producto_id: s.p.id, vendedor_id: s.v.id, cupo_total: 1 }))).toBe("OK");
  });
});

describe("estados, PIN y confirmación", () => {
  test("transiciones inválidas: no se suspende una concesión ACTIVANDO", async () => {
    const s = await escenario(e);
    const c = await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    expect(await codigo(cambiarEstadoConcesion(e.d, e.admin, c.concesionId, "suspender"))).toBe("transicion_invalida");
  });

  test("cada cambio de estado deja un evento firmable para el validador, en orden", async () => {
    const s = await escenario(e);
    const c = await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    await confirmarActivacion(e.d, { concesion_id: c.concesionId, evento_idempotency_key: claveEmision(c.concesionId) });
    await cambiarEstadoConcesion(e.d, s.vendedor, c.concesionId, "suspender", "mora");
    await cambiarEstadoConcesion(e.d, e.admin, c.concesionId, "reactivar");
    await cambiarEstadoConcesion(e.d, e.admin, c.concesionId, "revocar");
    expect((await eventosDe(c.concesionId)).map((x) => x.tipo)).toEqual([
      "credencial.emitida", "concesion.suspendida", "concesion.reactivada", "concesion.revocada",
    ]);
    const claves = (await eventosDe(c.concesionId)).map((x) => x.idempotencyKey);
    expect(new Set(claves).size).toBe(claves.length);
  });

  test("regenerar PIN: PIN nuevo en claro solo para quien lo pide; en el evento solo el hash", async () => {
    const s = await escenario(e);
    const c = await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    const r = await regenerarPin(e.d, s.vendedor, c.concesionId);
    expect(r.pin).toMatch(/^\d{6}$/);
    const ev = EventoSchema.parse((await eventosDe(c.concesionId)).at(-1)!.carga);
    expect(ev.tipo).toBe("credencial.pin_regenerado");
    if (ev.tipo === "credencial.pin_regenerado") expect(ev.carga.hash_pin).toBe(hashPin(CONFIG_PRUEBA.pinSecreto, c.concesionId, r.pin));
    expect(JSON.stringify(await e.db.select().from(outbox))).not.toContain(`"${r.pin}"`);
    await cambiarEstadoConcesion(e.d, e.admin, c.concesionId, "revocar");
    expect(await codigo(regenerarPin(e.d, e.admin, c.concesionId))).toBe("transicion_invalida");
  });

  test("confirmar activación es idempotente y exige la clave del evento de ESA concesión", async () => {
    const s = await escenario(e);
    const c = await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    const otra = await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    expect(await codigo(confirmarActivacion(e.d, { concesion_id: c.concesionId, evento_idempotency_key: claveEmision(otra.concesionId) }))).toBe("entrada:evento_no_corresponde");
    const primera = await confirmarActivacion(e.d, { concesion_id: c.concesionId, evento_idempotency_key: claveEmision(c.concesionId) });
    const segunda = await confirmarActivacion(e.d, { concesion_id: c.concesionId, evento_idempotency_key: claveEmision(c.concesionId) });
    expect([primera.cambio, segunda.cambio]).toEqual([true, false]);
    expect((await concesion(c.concesionId)).estado).toBe("ACTIVA");
    // una concesión revocada no resucita por una confirmación tardía
    await cambiarEstadoConcesion(e.d, e.admin, otra.concesionId, "revocar");
    await confirmarActivacion(e.d, { concesion_id: otra.concesionId, evento_idempotency_key: claveEmision(otra.concesionId) });
    expect((await concesion(otra.concesionId)).estado).toBe("REVOCADA");
  });
});

describe("auditoría con cadena de hashes", () => {
  test("registra quién dio qué permiso y la cadena verifica", async () => {
    const s = await escenario(e);
    await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    const { filas, cadena } = await listarAuditoria(e.d, e.admin);
    expect(cadena.ok).toBe(true);
    expect(filas.some((f) => f.accion === "asignacion.otorgada" && f.actorId === e.admin.id)).toBe(true);
    expect(filas.some((f) => f.accion === "concesion.emitida" && f.actorId === s.vendedor.id)).toBe(true);
  });

  test("detecta una fila alterada, borrada o reordenada (aun con el trigger desactivado)", async () => {
    const s = await escenario(e);
    await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    expect((await verificarCadena(e.db)).ok).toBe(true);
    const [ultima] = await e.db.select().from(auditoria).orderBy(auditoria.id).limit(1);
    await e.base.exec("ALTER TABLE gestion.auditoria DISABLE TRIGGER auditoria_sin_cambios");
    try {
      await e.base.exec(`UPDATE gestion.auditoria SET accion = 'otra' WHERE id = ${ultima!.id}`);
      const r = await verificarCadena(e.db);
      expect(r.ok).toBe(false);
      expect(!r.ok && r.enId).toBe(ultima!.id);
      await e.base.exec(`UPDATE gestion.auditoria SET accion = '${ultima!.accion}' WHERE id = ${ultima!.id}`);
      expect((await verificarCadena(e.db)).ok).toBe(true);
      await e.base.exec(`DELETE FROM gestion.auditoria WHERE id = ${ultima!.id}`);
      expect((await verificarCadena(e.db)).ok).toBe(false);
    } finally {
      await e.base.exec("ALTER TABLE gestion.auditoria ENABLE TRIGGER auditoria_sin_cambios");
    }
  });

  test("se niega a registrar secretos", async () => {
    await expect(e.db.transaction((tx) => registrar(tx, {
      actorId: "x", actorRol: "administrador", accion: "a", objetoTipo: "t", objetoId: "1", despues: { anidado: { pin: "123456" } },
    }, e.d.reloj()))).rejects.toThrow(/secreto/);
  });
});

describe("dónde se pide el PIN (portal o dentro del producto)", () => {
  test("por defecto el enlace apunta al validador (portal de la plataforma)", async () => {
    const s = await escenario(e, 2);
    const r = await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    expect(r.enlace).toMatch(/^https:\/\/acceso\.test\/a\/[A-Za-z0-9_-]{43}$/);
    expect(s.p).toMatchObject({ pinEn: "portal", urlEnlace: null });
  });

  test("con el PIN en el producto, el enlace apunta a la URL base del producto (sin barras de más) y el mismo token", async () => {
    const s = await escenario(e, 2, { pin_en: "producto", url_enlace: "https://micurso.test/acceso///" });
    expect(s.p).toMatchObject({ pinEn: "producto", urlEnlace: "https://micurso.test/acceso" });
    const r = await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    expect(r.enlace).toMatch(/^https:\/\/micurso\.test\/acceso\/[A-Za-z0-9_-]{43}$/);
    const token = r.enlace.split("/acceso/")[1]!;
    const [ev] = await eventosDe(r.concesionId);
    expect(JSON.stringify(ev!.carga)).not.toContain(token); // al outbox solo va el hash, igual que con el portal
    expect(EventoSchema.parse(ev!.carga).tipo).toBe("credencial.emitida");
  });

  test("PIN en el producto SIN url_enlace: rechazado (contrato y base de datos)", async () => {
    await expect(crearProducto(e.d, e.admin, { slug: "sin-url", nombre: "Sin URL", tipo: "html", origen: "https://x.test", pin_en: "producto" })).rejects.toThrow();
    await expect(e.base.exec(`INSERT INTO gestion.productos(slug,nombre,tipo,modo_validacion,origen,pin_en) VALUES('z9','z','html','jwt','u','producto')`)).rejects.toThrow(/enlace_coherente/);
  });
});

describe("emisión directa del administrador (sin vendedor)", () => {
  test("emite sin vendedor ni cupo, y la cuenta interna no aparece en las listas", async () => {
    const p = await crearProducto(e.d, e.admin, { slug: "directo-1", nombre: "Directo", tipo: "html", origen: "https://d.test" });
    const uno = await emitirConcesion(e.d, e.admin, { producto_id: p.id });
    const dos = await emitirConcesion(e.d, e.admin, { producto_id: p.id });
    expect((await concesion(uno.concesionId)).asignacionId).toBe((await concesion(dos.concesionId)).asignacionId);
    expect((await asignacion((await concesion(dos.concesionId)).asignacionId)).cupoUsado).toBe(2);
    expect((await listarVendedores(e.d, e.admin)).map((v) => v.usuario)).not.toContain("__directo__");
    expect((await listarAsignaciones(e.d, e.admin)).filter((a) => a.productoId === p.id)).toEqual([]);
    expect((await listarConcesiones(e.d, e.admin)).map((c) => c.id)).toContain(uno.concesionId);
  });

  test("un vendedor no puede emitir por producto, y hay que indicar exactamente un origen", async () => {
    const { vendedor, p, a } = await escenario(e);
    expect(await codigo(emitirConcesion(e.d, vendedor, { producto_id: p.id }))).toBe("sin_permiso");
    await expect(emitirConcesion(e.d, e.admin, { producto_id: p.id, asignacion_id: a.id })).rejects.toThrow();
    await expect(emitirConcesion(e.d, e.admin, {})).rejects.toThrow();
  });
});
