import { describe, expect, test } from "vitest";
import { buscar, grupoDe, quePaso, recordatorioDe } from "../src/componentes/conversaciones-vista.ts";
import type { ConversacionListaPanel } from "../src/componentes/tipos.ts";

const AHORA = new Date("2026-12-24T12:00:00-04:00");
const chat = (x: Partial<ConversacionListaPanel> = {}): ConversacionListaPanel => ({
  id: "1", resourceId: "59160000000", nombre: "Ána", estado: "agente", tomadaPor: null, ultimoAutor: "agente", vistaPrevia: "¿Cuántas?",
  ultimoEn: AHORA.toISOString(), sinLeer: 0, motivo: null, nivel: null, seguimiento: null, resumen: null, pedido: null,
  recordatorio: { enviadoEn: null, proximoEn: null, pedidos: [], silenciado: false }, ...x,
});
const pedido = (situacion: "por_revisar" | "por_pagar" | "pagado") => ({ codigo: "P-0002", totalCentavos: 2000, situacion });
const rec = (x: object) => ({ enviadoEn: null, proximoEn: null, pedidos: [], silenciado: false, ...x });

describe("vista de conversaciones", () => {
  test("cada chat cae en un solo grupo y lo urgente manda", () => {
    expect(grupoDe(chat())).toBe("nuevo");
    expect(grupoDe(chat({ nivel: "tibio" }))).toBe("tibio");
    expect(grupoDe(chat({ nivel: "tibio", pedido: pedido("por_pagar") }))).toBe("por_pagar");
    expect(grupoDe(chat({ nivel: "caliente", pedido: pedido("pagado") }))).toBe("compro");
    expect(grupoDe(chat({ pedido: pedido("por_revisar") }))).toBe("te_necesita");
    expect(grupoDe(chat({ estado: "pide_persona", pedido: pedido("por_pagar") }))).toBe("te_necesita");
  });

  test("dice qué pasó con el cliente", () => {
    expect(quePaso(chat({ pedido: pedido("por_pagar") }))).toBe("Pedido P-0002 de Bs 20 sin pagar");
    expect(quePaso(chat({ resumen: "Preguntó el precio" }))).toBe("Preguntó el precio");
    expect(quePaso(chat())).toBe("¿Cuántas?");
  });

  test("dice a qué hora sale o salió el recordatorio", () => {
    const de = (x: Partial<ConversacionListaPanel>) => recordatorioDe(chat(x), AHORA)?.texto;
    expect(de({ recordatorio: rec({ proximoEn: "2026-12-24T16:33:00Z" }) })).toBe("Recordatorio a las 12:33");
    expect(de({ recordatorio: rec({ proximoEn: "2026-12-25T12:00:00Z" }) })).toBe("Recordatorio mañana a las 08:00");
    expect(de({ recordatorio: rec({ proximoEn: "2026-12-24T15:58:00Z" }) })).toBe("Recordatorio: sale en unos minutos");
    expect(de({ recordatorio: rec({ enviadoEn: "2026-12-24T14:59:00Z", proximoEn: "2026-12-24T17:00:00Z" }) })).toBe("Recordatorio enviado 10:59");
    expect(de({ recordatorio: rec({ silenciado: true, proximoEn: "2026-12-24T17:00:00Z" }) })).toContain("No se le recuerda");
    expect(de({ nivel: "frio", recordatorio: rec({ proximoEn: "2026-12-24T17:00:00Z" }) })).toBe("Sin recordatorio");
    expect(recordatorioDe(chat({ recordatorio: null }), AHORA)).toBeNull(); // el agente no respondió
  });

  test("avisa quién recibe el mensaje de Navidad y a qué hora", () => {
    const de = (x: Partial<ConversacionListaPanel>) => recordatorioDe(chat(x), AHORA)?.texto;
    const navidadEn = "2026-12-25T03:40:00Z", ya = "2026-12-24T14:59:00Z";
    expect(de({ nivel: "tibio", recordatorio: rec({ enviadoEn: ya, navidadEn }) })).toBe("🎄 Mensaje de Navidad a las 23:40");
    expect(de({ nivel: "tibio", recordatorio: rec({ proximoEn: "2026-12-25T12:00:00Z", navidadEn }) })).toBe("🎄 Mensaje de Navidad a las 23:40");
    expect(de({ nivel: "tibio", recordatorio: rec({ proximoEn: "2026-12-24T17:00:00Z", navidadEn }) })).toBe("Recordatorio a las 13:00");
    expect(de({ nivel: null, recordatorio: rec({ navidadEn }) })).toBe("🎄 Mensaje de Navidad a las 23:40");
    expect(de({ nivel: "tibio", recordatorio: rec({ navidadEn: ya }) })).toBe("🎄 Mensaje de Navidad: sale en unos minutos");
    expect(de({ nivel: "tibio", recordatorio: rec({ enviadoEn: ya, navidadEnviadaEn: ya }) })).toBe("🎄 Mensaje de Navidad enviado 10:59");
    expect(de({ nivel: "frio", recordatorio: rec({ navidadEn }) })).toBe("Sin recordatorio");
    expect(de({ nivel: "caliente", recordatorio: rec({ navidadEn }) })).toBe("🎄 Mensaje de Navidad a las 23:40");
    expect(de({ nivel: "caliente", pedido: pedido("pagado"), recordatorio: rec({ navidadEn }) })).toBe("🎄 Mensaje de Navidad a las 23:40");
    expect(de({ nivel: "tibio", recordatorio: rec({ silenciado: true, navidadEn }) })).toContain("No se le recuerda");
  });

  test("el pedido sin pagar tiene su propio recordatorio", () => {
    const base = { pedido: pedido("por_pagar") }, ya = { enviadoEn: "2026-12-24T12:00:00Z", proximoEn: "2026-12-24T17:00:00Z" };
    expect(recordatorioDe(chat({ ...base, recordatorio: rec(ya) }), AHORA)?.texto).toBe("Recordatorio a las 13:00");
    expect(recordatorioDe(chat({ ...base, recordatorio: rec({ ...ya, pedidos: ["P-0002"] }) }), AHORA)?.texto).toBe("Recordatorio enviado 08:00");
  });

  test("busca por nombre sin importar tildes, por teléfono y por pedido", () => {
    const chats = [chat(), chat({ id: "2", nombre: "Luis", resourceId: "59170000001", pedido: pedido("pagado") })];
    expect(buscar(chats, "ana").map((c) => c.id)).toEqual(["1"]);
    expect(buscar(chats, "7000").map((c) => c.id)).toEqual(["2"]);
    expect(buscar(chats, "p-0002").map((c) => c.id)).toEqual(["2"]);
    expect(buscar(chats, " ")).toHaveLength(2);
  });
});
