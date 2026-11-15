import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { eq } from "drizzle-orm";
import { credenciales, eventosAplicados } from "../src/datos/esquema.ts";
import { CONFIG, crearEntorno, darDeAlta, entrega, eventoCambio, eventoEmitida, type Entorno } from "./ayudas.ts";
import { hashPin, hashToken } from "@plataforma/contratos";

let e: Entorno;
beforeAll(async () => { e = await crearEntorno(); });
afterAll(async () => { await e.cerrar(); });
const cred = async (id: string) => (await e.db.select().from(credenciales).where(eq(credenciales.concesionId, id)))[0]!;

describe("receptor de eventos: firma y anti-repetición", () => {
  test("firma válida: crea la credencial (solo hashes) y confirma la activación a gestion", async () => {
    const { evento, cred: c } = eventoEmitida(e, { ttl: 600, origen: "https://p.test/entrar" });
    e.confirmaciones.length = 0;
    const r = await entrega(e, evento);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ estado: "aplicado" });
    const fila = await cred(c.concesionId);
    expect(fila).toMatchObject({ estado: "ACTIVA", productoSlug: "microcurso", ttlTokenSegundos: 600, productoOrigen: "https://p.test/entrar", versionSesion: 1 });
    expect(fila.hashToken).toBe(hashToken(c.token));
    expect(fila.hashPin).toBe(hashPin(CONFIG.pinSecreto, c.concesionId, c.pin));
    expect(JSON.stringify(fila)).not.toContain(c.token);
    expect(e.confirmaciones).toHaveLength(1);
    expect(e.confirmaciones[0]!.url).toBe("https://gestion.test/api/interno/activaciones");
    expect(JSON.parse(e.confirmaciones[0]!.body)).toEqual({ concesion_id: c.concesionId, evento_idempotency_key: evento.idempotency_key });
  });

  test("firma inválida (secreto ajeno o cuerpo alterado): 401 y no se aplica nada", async () => {
    const { evento, cred: c } = eventoEmitida(e);
    expect((await entrega(e, evento, { secreto: "x".repeat(40) })).status).toBe(401);
    const alterado = JSON.stringify(evento).replace("microcurso", "otro-curso");
    const r = await e.app.request("/v1/eventos", { method: "POST", body: alterado, headers: { ...(await headersDe(evento)), "content-type": "application/json" } });
    expect(r.status).toBe(401);
    expect(await e.db.select().from(credenciales).where(eq(credenciales.concesionId, c.concesionId))).toHaveLength(0);
  });

  test("sin cabeceras de firma: 401", async () => {
    const { evento } = eventoEmitida(e);
    expect((await e.app.request("/v1/eventos", { method: "POST", body: JSON.stringify(evento) })).status).toBe(401);
  });

  test("anti-repetición: una entrega capturada y reenviada más tarde se rechaza aunque la firma sea auténtica", async () => {
    const { evento, cred: c } = eventoEmitida(e);
    const vieja = Math.floor(e.reloj.ahora.getTime() / 1000) - 3600;
    expect((await entrega(e, evento, { marca: vieja })).status).toBe(401);
    expect((await entrega(e, evento, { marca: vieja + 7200 + 3600 })).status).toBe(401); // marca del futuro
    expect(await e.db.select().from(credenciales).where(eq(credenciales.concesionId, c.concesionId))).toHaveLength(0);
  });

  test("la clave de idempotencia de la cabecera debe ser la del evento", async () => {
    const { evento } = eventoEmitida(e);
    expect((await entrega(e, evento, { idem: "otra-clave-cualquiera" })).status).toBe(400);
  });

  test("cuerpo que no cumple el contrato: 400 (p. ej. PIN en claro en lugar de hash)", async () => {
    const { evento } = eventoEmitida(e);
    const malo = JSON.parse(JSON.stringify(evento));
    malo.carga.hash_pin = "123456";
    expect((await entrega(e, malo)).status).toBe(400);
    expect((await entrega(e, evento, { cuerpo: "no es json", idem: evento.idempotency_key })).status).toBe(400);
  });
});

describe("receptor de eventos: idempotencia", () => {
  test("el mismo evento dos veces (o cien en paralelo) se aplica UNA vez", async () => {
    const { evento, cred: c } = eventoEmitida(e);
    const rs = await Promise.all(Array.from({ length: 20 }, () => entrega(e, evento)));
    expect(rs.every((r) => r.status === 200)).toBe(true);
    const estados = await Promise.all(rs.map(async (r) => (await r.json()).estado));
    expect(estados.filter((s) => s === "aplicado")).toHaveLength(1);
    expect(await e.db.select().from(credenciales).where(eq(credenciales.concesionId, c.concesionId))).toHaveLength(1);
    expect(await e.db.select().from(eventosAplicados).where(eq(eventosAplicados.idempotencyKey, evento.idempotency_key))).toHaveLength(1);
  });

  test("un cambio repetido no vuelve a subir la versión de sesión", async () => {
    const c = await darDeAlta(e);
    const susp = eventoCambio(e, "concesion.suspendida", c.concesionId);
    await entrega(e, susp); await entrega(e, susp); await entrega(e, susp);
    expect((await cred(c.concesionId)).versionSesion).toBe(2);
  });

  test("evento que falla a medias (credencial desconocida) NO queda marcado como aplicado: gestion lo reintentará", async () => {
    const ev = eventoCambio(e, "concesion.suspendida", "00000000-0000-4000-8000-0000000fffff");
    const r = await entrega(e, ev);
    expect(r.status).toBe(409);
    expect(await e.db.select().from(eventosAplicados).where(eq(eventosAplicados.idempotencyKey, ev.idempotency_key))).toHaveLength(0);
  });
});

describe("receptor de eventos: efecto sobre la credencial", () => {
  test("suspender → reactivar → revocar; revocada es terminal", async () => {
    const c = await darDeAlta(e);
    await entrega(e, eventoCambio(e, "concesion.suspendida", c.concesionId));
    expect(await cred(c.concesionId)).toMatchObject({ estado: "SUSPENDIDA", versionSesion: 2 });
    await entrega(e, eventoCambio(e, "concesion.reactivada", c.concesionId));
    expect(await cred(c.concesionId)).toMatchObject({ estado: "ACTIVA", versionSesion: 2 });
    await entrega(e, eventoCambio(e, "concesion.revocada", c.concesionId));
    expect(await cred(c.concesionId)).toMatchObject({ estado: "REVOCADA", versionSesion: 3 });
    await entrega(e, eventoCambio(e, "concesion.reactivada", c.concesionId));
    expect(await cred(c.concesionId)).toMatchObject({ estado: "REVOCADA", versionSesion: 3 });
  });

  test("PIN regenerado: cambia el hash y limpia fallos y bloqueo", async () => {
    const c = await darDeAlta(e);
    await e.db.update(credenciales).set({ pinFallosSeguidos: 5, bloqueadoHasta: new Date(e.reloj.ahora.getTime() + 3_600_000) }).where(eq(credenciales.concesionId, c.concesionId));
    const nuevo = hashPin(CONFIG.pinSecreto, c.concesionId, "654321");
    const ev = { tipo: "credencial.pin_regenerado" as const, idempotency_key: `credencial.pin_regenerado:${c.concesionId}:a1`, emitido_en: e.reloj.ahora.toISOString(), carga: { concesion_id: c.concesionId, hash_pin: nuevo, actor_id: "v1" } };
    expect((await entrega(e, ev)).status).toBe(200);
    expect(await cred(c.concesionId)).toMatchObject({ hashPin: nuevo, pinFallosSeguidos: 0, bloqueadoHasta: null });
  });
});

describe("confirmación de activación a gestion", () => {
  test("si gestion no responde, el evento YA está aplicado pero se pide reintento (503) y al reintentar se confirma", async () => {
    const { evento, cred: c } = eventoEmitida(e);
    e.gestion.responde = "red";
    const r1 = await entrega(e, evento);
    expect(r1.status).toBe(503);
    expect((await cred(c.concesionId)).estado).toBe("ACTIVA"); // el cliente ya puede entrar
    e.gestion.responde = 200;
    const r2 = await entrega(e, evento);
    expect(r2.status).toBe(200);
    expect(await r2.json()).toEqual({ estado: "repetido" });
    const [fila] = await e.db.select().from(eventosAplicados).where(eq(eventosAplicados.idempotencyKey, evento.idempotency_key));
    expect(fila!.confirmadoEn).not.toBeNull();
    const n = e.confirmaciones.length;
    await entrega(e, evento); // ya confirmada: no vuelve a llamar a gestion
    expect(e.confirmaciones.length).toBe(n);
  });

  test("gestion responde 500: también se reintenta", async () => {
    const { evento } = eventoEmitida(e);
    e.gestion.responde = 500;
    expect((await entrega(e, evento)).status).toBe(503);
    e.gestion.responde = 200;
    expect((await entrega(e, evento)).status).toBe(200);
  });
});

async function headersDe(ev: Parameters<typeof entrega>[1]) {
  const { firmarEntrega, CABECERAS_EVENTO } = await import("@plataforma/contratos");
  const marca = Math.floor(e.reloj.ahora.getTime() / 1000);
  return { [CABECERAS_EVENTO.marcaTiempo]: String(marca), [CABECERAS_EVENTO.firma]: firmarEntrega(CONFIG.eventosSecreto, marca, JSON.stringify(ev)), [CABECERAS_EVENTO.idempotencia]: ev.idempotency_key };
}
