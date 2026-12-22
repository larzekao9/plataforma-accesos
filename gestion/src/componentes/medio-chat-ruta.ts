export interface MedioDeMensaje {
  tipo: string;
  mediaId?: string | null;
  mediaUrl?: string | null;
}

/** Dónde pedir el archivo de un mensaje. Siempre a este mismo servidor: nunca a una dirección de fuera. */
export function rutaDeMedio(m: MedioDeMensaje): { clase: "imagen" | "video" | "audio"; src: string } | null {
  const clase = m.tipo === "video" ? "video" : m.tipo === "audio" ? "audio" : ["image", "sticker", "buttons"].includes(m.tipo) ? "imagen" : null;
  if (!clase) return null;
  if (m.mediaId) return { clase, src: `/api/ventas/conversaciones/medio?id=${encodeURIComponent(m.mediaId)}` };
  const publico = /^https?:\/\/[^/]+(\/api\/publico\/medios\/[A-Za-z0-9-]+)$/.exec(m.mediaUrl ?? "");
  return publico ? { clase, src: publico[1]! } : null;
}
