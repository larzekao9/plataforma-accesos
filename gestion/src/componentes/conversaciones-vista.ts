import type { ConversacionListaPanel } from "./tipos";

/** Cada chat cae en un solo grupo: lo más urgente manda. */
export type Grupo = "te_necesita" | "por_pagar" | "caliente" | "tibio" | "compro" | "frio" | "nuevo";

export const GRUPOS: Record<Grupo, { filtro: string; etiqueta: string; clase: string }> = {
  te_necesita: { filtro: "Te necesitan", etiqueta: "Te necesita", clase: "bg-bad-soft text-bad-text" },
  por_pagar: { filtro: "Por pagar", etiqueta: "Por pagar", clase: "bg-warn-soft text-warn-text" },
  caliente: { filtro: "Calientes", etiqueta: "🔥 Caliente", clase: "bg-warn-soft text-warn-text" },
  tibio: { filtro: "Tibios", etiqueta: "🙂 Tibio", clase: "bg-soft text-texto" },
  compro: { filtro: "Compraron", etiqueta: "Compró", clase: "bg-ok-soft text-ok-text" },
  frio: { filtro: "Fríos", etiqueta: "❄️ Frío", clase: "bg-soft text-muted" },
  nuevo: { filtro: "Nuevos", etiqueta: "Nuevo", clase: "bg-primary-soft text-primary-strong" },
};

export function grupoDe(c: ConversacionListaPanel): Grupo {
  if (c.estado === "pide_persona" || c.pedido?.situacion === "por_revisar") return "te_necesita";
  if (c.pedido?.situacion === "por_pagar") return "por_pagar";
  if (c.pedido?.situacion === "pagado") return "compro";
  return c.nivel ?? "nuevo";
}

export const bsCorto = (centavos: number) => `Bs ${(centavos / 100).toLocaleString("es-BO", { maximumFractionDigits: 2 })}`;

/** En una frase, qué pasó con este cliente. */
export function quePaso(c: ConversacionListaPanel): string {
  const p = c.pedido;
  if (p?.situacion === "por_revisar") return `Mandó su comprobante del ${p.codigo}: falta aprobarlo`;
  if (c.estado === "pide_persona") return c.motivo || "Espera que le conteste una persona";
  if (p?.situacion === "por_pagar") return `Pedido ${p.codigo} de ${bsCorto(p.totalCentavos)} sin pagar`;
  if (p?.situacion === "pagado") return `Pagó el pedido ${p.codigo}`;
  return c.resumen || c.vistaPrevia || "Sin mensajes";
}

const hora = (d: Date) => d.toLocaleTimeString("es-BO", { timeZone: "America/La_Paz", hour: "2-digit", minute: "2-digit", hour12: false });
const dia = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/La_Paz" });
function cuando(iso: string, ahora: Date): string {
  const d = new Date(iso), dias = Math.round((Date.parse(dia(d)) - Date.parse(dia(ahora))) / 86_400_000);
  const prefijo = dias === 0 ? "" : dias === 1 ? "mañana " : dias === -1 ? "ayer " : `${dia(d).slice(8)}/${dia(d).slice(5, 7)} `;
  return `${prefijo}${hora(d)}`;
}

export interface TextoRecordatorio { tipo: "sale" | "enviado" | "apagado" | "ninguno"; texto: string }

/** A qué hora sale o salió el recordatorio. Un pedido sin pagar tiene el suyo aunque ya haya recibido otro. */
export function recordatorioDe(c: ConversacionListaPanel, ahora = new Date()): TextoRecordatorio | null {
  const r = c.recordatorio;
  if (!r) return null;
  if (r.silenciado) return { tipo: "apagado", texto: "No se le recuerda (lo apagaste)" };
  const g = grupoDe(c);
  const leToca = g === "por_pagar" ? !r.pedidos.includes(c.pedido?.codigo ?? "") : g !== "te_necesita" && g !== "compro" && g !== "frio" && !r.enviadoEn;
  // El mensaje de Navidad va a los tibios y a los pedidos sin pagar, aunque ya tengan su recordatorio. Se muestra lo que salga primero.
  const navidad = g === "tibio" || g === "por_pagar" || g === "nuevo" ? r.navidadEn : null;
  if (navidad && !(leToca && r.proximoEn && new Date(r.proximoEn) < new Date(navidad))) {
    if (new Date(navidad) <= ahora) return { tipo: "sale", texto: "🎄 Mensaje de Navidad: sale en unos minutos" };
    return { tipo: "sale", texto: `🎄 Mensaje de Navidad a las ${cuando(navidad, ahora)}${g === "nuevo" ? ", si queda tibio" : ""}` };
  }
  if (leToca && r.proximoEn) {
    return new Date(r.proximoEn) <= ahora ? { tipo: "sale", texto: "Recordatorio: sale en unos minutos" } : { tipo: "sale", texto: `Recordatorio a las ${cuando(r.proximoEn, ahora)}`.replace("a las mañana", "mañana a las") };
  }
  if (r.navidadEnviadaEn && r.navidadEnviadaEn === r.enviadoEn) return { tipo: "enviado", texto: `🎄 Mensaje de Navidad enviado ${cuando(r.navidadEnviadaEn, ahora)}` };
  if (r.enviadoEn) return { tipo: "enviado", texto: `Recordatorio enviado ${cuando(r.enviadoEn, ahora)}` };
  return { tipo: "ninguno", texto: "Sin recordatorio" };
}

const plano = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
export function buscar(chats: ConversacionListaPanel[], texto: string): ConversacionListaPanel[] {
  const q = plano(texto.trim());
  return q ? chats.filter((c) => plano(`${c.nombre ?? ""} ${c.resourceId} ${c.pedido?.codigo ?? ""}`).includes(q)) : chats;
}
