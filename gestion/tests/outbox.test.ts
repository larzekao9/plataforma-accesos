import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { eq } from "drizzle-orm";
import { CABECERAS_EVENTO, EventoSchema, verificarEntrega } from "@plataforma/contratos";
import { cambiarEstadoConcesion, claveEmision, confirmarActivacion, emitirConcesion } from "../src/casos-uso/index.ts";
import { outbox } from "../src/datos/esquema.ts";
import { procesarOutbox, type Enviar } from "../src/publicador/worker.ts";
import { crearEntorno, escenario, CONFIG_PRUEBA, type Entorno } from "./ayudas.ts";

let e: Entorno;
beforeAll(async () => { e = await crearEntorno(); });
afterAll(async () => { await e.cerrar(); });

interface Llamada { url: string; headers: Record<string, string>; body: string }
/** `solo`: las respuestas programadas aplican solo a las entregas de esa concesión (el resto responde 200). */
function falso(respuestas: Array<number | "red"> = [], solo?: string): { enviar: Enviar; llamadas: Llamada[] } {
  const llamadas: Llamada[] = [];
  let i = 0;
  const enviar: Enviar = async (url, init) => {
    llamadas.push({ url, headers: init.headers, body: init.body });
    const r = solo && !init.body.includes(solo) ? 200 : (respuestas[i++] ?? 200);
    if (r === "red") throw new Error("ECONNREFUSED http://secreto.interno");
    return { status: r };
  };
  return { enviar, llamadas };
}
const opciones = (enviar: Enviar, azar = () => 0.9999999) => ({
  db: e.db, validadorUrl: CONFIG_PRUEBA.validadorUrl, eventosSecreto: CONFIG_PRUEBA.eventosSecreto, reloj: e.d.reloj, azar, enviar,
});
const pendientes = async (concesionId: string) =>
  (await e.db.select().from(outbox).where(eq(outbox.concesionId, concesionId))).filter((x) => !x.entregadoEn).sort((a, b) => a.id - b.id);

describe("worker del outbox", () => {
  test("entrega el evento firmado (HMAC + marca) con su clave de idempotencia", async () => {
    const s = await escenario(e);
    const c = await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    const f = falso();
    const r = await procesarOutbox(opciones(f.enviar));
    expect(r.entregados).toBeGreaterThanOrEqual(1);
    const ll = f.llamadas.find((x) => x.body.includes(c.concesionId))!;
    expect(ll.url).toBe("https://acceso.test/v1/eventos");
    expect(verificarEntrega({
      secreto: CONFIG_PRUEBA.eventosSecreto, firma: ll.headers[CABECERAS_EVENTO.firma], marca: ll.headers[CABECERAS_EVENTO.marcaTiempo],
      cuerpo: ll.body, ahoraSegundos: Math.floor(e.d.reloj().getTime() / 1000),
    })).toBe("ok");
    expect(ll.headers[CABECERAS_EVENTO.idempotencia]).toBe(claveEmision(c.concesionId));
    expect(EventoSchema.safeParse(JSON.parse(ll.body)).success).toBe(true);
    expect(ll.body).not.toContain(c.pin); // nunca el PIN en claro
    expect(await pendientes(c.concesionId)).toHaveLength(0);
  });

  test("no vuelve a entregar lo ya entregado", async () => {
    const s = await escenario(e);
    await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    await procesarOutbox(opciones(falso().enviar));
    const f = falso();
    expect((await procesarOutbox(opciones(f.enviar))).entregados).toBe(0);
    expect(f.llamadas).toHaveLength(0);
  });

  test("fallo: reintenta más tarde con backoff, misma clave de idempotencia, y registra solo el código", async () => {
    const s = await escenario(e);
    const c = await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    const f1 = falso([503], c.concesionId);
    await procesarOutbox(opciones(f1.enviar));
    let [fila] = await pendientes(c.concesionId);
    expect(fila!.intentos).toBe(1);
    expect(fila!.ultimoError).toBe("http_503");
    expect(fila!.proximoIntento.getTime()).toBeGreaterThan(e.d.reloj().getTime());

    const f2 = falso();
    await procesarOutbox(opciones(f2.enviar)); // todavía no toca
    expect(f2.llamadas.filter((x) => x.body.includes(c.concesionId))).toHaveLength(0);

    e.reloj.ahora = new Date(fila!.proximoIntento.getTime() + 1000);
    const f3 = falso(["red"], c.concesionId);
    await procesarOutbox(opciones(f3.enviar));
    [fila] = await pendientes(c.concesionId);
    expect(fila!.intentos).toBe(2);
    expect(fila!.ultimoError).toBe("red"); // sin la URL ni el mensaje del error
    expect(f3.llamadas[0]!.headers[CABECERAS_EVENTO.idempotencia]).toBe(claveEmision(c.concesionId));

    e.reloj.ahora = new Date(fila!.proximoIntento.getTime() + 1000);
    const f4 = falso();
    await procesarOutbox(opciones(f4.enviar));
    expect(await pendientes(c.concesionId)).toHaveLength(0);
    expect(f4.llamadas[0]!.headers[CABECERAS_EVENTO.idempotencia]).toBe(claveEmision(c.concesionId));
  });

  test("el tiempo de espera crece con los fallos y respeta el jitter", async () => {
    const s = await escenario(e);
    const c = await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    const esperas: number[] = [];
    for (let i = 0; i < 4; i++) {
      await procesarOutbox(opciones(falso([500], c.concesionId).enviar, () => 0.9999999));
      const [fila] = await pendientes(c.concesionId);
      esperas.push((fila!.proximoIntento.getTime() - e.d.reloj().getTime()) / 1000);
      e.reloj.ahora = new Date(fila!.proximoIntento.getTime());
    }
    expect(esperas).toEqual([5, 10, 20, 40]);
  });

  test("los eventos de una concesión salen EN ORDEN: no se adelanta uno si el anterior no se entregó", async () => {
    const s = await escenario(e);
    const c = await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    await confirmarActivacion(e.d, { concesion_id: c.concesionId, evento_idempotency_key: claveEmision(c.concesionId) });
    await cambiarEstadoConcesion(e.d, e.admin, c.concesionId, "revocar");

    await procesarOutbox(opciones(falso([500], c.concesionId).enviar, () => 0.9999999)); // falla `credencial.emitida`
    const f = falso();
    await procesarOutbox(opciones(f.enviar));
    expect(f.llamadas.filter((x) => x.body.includes(c.concesionId))).toHaveLength(0); // la revocación espera

    const [primero] = await pendientes(c.concesionId);
    e.reloj.ahora = new Date(primero!.proximoIntento.getTime() + 1000);
    const g = falso();
    await procesarOutbox(opciones(g.enviar));
    // En una pasada sale el primero; el segundo en la siguiente
    await procesarOutbox(opciones(g.enviar));
    const tipos = g.llamadas.filter((x) => x.body.includes(c.concesionId)).map((x) => JSON.parse(x.body).tipo);
    expect(tipos).toEqual(["credencial.emitida", "concesion.revocada"]);
  });

  test("concesiones distintas no se bloquean entre sí", async () => {
    const s = await escenario(e);
    const a = await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    const b = await emitirConcesion(e.d, s.vendedor, { asignacion_id: s.a.id });
    const f = falso([500, 200], a.concesionId);
    await procesarOutbox({ ...opciones(f.enviar), lote: 50 });
    expect(await pendientes(a.concesionId)).toHaveLength(1); // la que falló sigue pendiente…
    expect(await pendientes(b.concesionId)).toHaveLength(0); // …y la otra salió igual
  });
});
