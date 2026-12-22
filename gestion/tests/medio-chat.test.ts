import { describe, expect, test } from "vitest";
import { rutaDeMedio } from "../src/componentes/medio-chat-ruta.ts";
import { responderPorPartes } from "../src/web/por-partes.ts";

describe("medios del chat", () => {
  test("lo que mandó el agente se pide a este mismo servidor", () => {
    expect(rutaDeMedio({ tipo: "video", mediaUrl: "https://gestion.test/api/publico/medios/ab-1" })).toEqual({ clase: "video", src: "/api/publico/medios/ab-1" });
    expect(rutaDeMedio({ tipo: "image", mediaId: "salida/12" })?.src).toBe("/api/ventas/conversaciones/medio?id=salida%2F12");
  });
  test("una dirección de fuera o un mensaje de texto no cargan nada", () => {
    expect(rutaDeMedio({ tipo: "image", mediaUrl: "https://otro.test/foto.png" })).toBeNull();
    expect(rutaDeMedio({ tipo: "text", mediaId: "x" })).toBeNull();
  });
  test("los videos se entregan por partes", async () => {
    const pedir = (range?: string) => responderPorPartes(new Request("http://x.test", range ? { headers: { range } } : {}), new Uint8Array([0, 1, 2, 3, 4]), { "content-type": "video/mp4" });
    expect(pedir().status).toBe(200);
    const parte = pedir("bytes=1-2");
    expect(parte.status).toBe(206);
    expect(parte.headers.get("content-range")).toBe("bytes 1-2/5");
    expect([...new Uint8Array(await parte.arrayBuffer())]).toEqual([1, 2]);
    expect([...new Uint8Array(await pedir("bytes=-2").arrayBuffer())]).toEqual([3, 4]);
    expect(pedir("bytes=9-").status).toBe(416);
  });
});
