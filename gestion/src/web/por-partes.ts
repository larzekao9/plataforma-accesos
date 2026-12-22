/** Responde un archivo entero o el trozo pedido con `Range`: Safari no reproduce videos sin esto. */
export function responderPorPartes(req: Request, bytes: Uint8Array<ArrayBuffer>, cabeceras: Record<string, string>): Response {
  const comunes = { ...cabeceras, "accept-ranges": "bytes" };
  const total = bytes.byteLength;
  const pedido = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
  if (!pedido || (!pedido[1] && !pedido[2])) return new Response(bytes, { status: 200, headers: comunes });
  const desde = pedido[1] ? Number(pedido[1]) : Math.max(0, total - Number(pedido[2]));
  const hasta = pedido[1] && pedido[2] ? Math.min(Number(pedido[2]), total - 1) : total - 1;
  if (desde > hasta) return new Response(null, { status: 416, headers: { ...comunes, "content-range": `bytes */${total}` } });
  return new Response(bytes.slice(desde, hasta + 1), { status: 206, headers: { ...comunes, "content-range": `bytes ${desde}-${hasta}/${total}` } });
}
