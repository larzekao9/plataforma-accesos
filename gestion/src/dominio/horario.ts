// Horario de atención, vigencia del QR y lista "Listo para vender". Funciones puras.

export const DIAS = ["lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo"] as const;
export type Dia = (typeof DIAS)[number];

export const NOMBRE_DIA: Record<Dia, string> = {
  lunes: "Lunes", martes: "Martes", miercoles: "Miércoles", jueves: "Jueves", viernes: "Viernes", sabado: "Sábado", domingo: "Domingo",
};

export interface Intervalo { readonly desde: string; readonly hasta: string }
export type Horario = Record<Dia, Intervalo[]>;

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

export function horarioVacio(): Horario {
  return { lunes: [], martes: [], miercoles: [], jueves: [], viernes: [], sabado: [], domingo: [] };
}

export function limpiarTextoVenta(s: unknown, max = 200): string {
  const sinControl = Array.from(String(s ?? ""), (ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || code === 127 ? " " : ch;
  }).join("");
  return sinControl.replace(/\s+/g, " ").trim().slice(0, max);
}

/** Valida una semana: HH:MM, desde < hasta, máximo 2 turnos por día y sin solaparse. */
export function validarHorario(h: Horario): string | null {
  for (const d of DIAS) {
    const turnos = h[d] ?? [];
    if (turnos.length > 2) return `${NOMBRE_DIA[d]}: máximo 2 turnos.`;
    for (const t of turnos) {
      if (!HORA.test(t.desde) || !HORA.test(t.hasta)) return `${NOMBRE_DIA[d]}: use horas como 08:00.`;
      if (t.desde >= t.hasta) return `${NOMBRE_DIA[d]}: la hora de cierre debe ser después de la apertura.`;
    }
    if (turnos.length === 2 && turnos[0]!.hasta > turnos[1]!.desde) return `${NOMBRE_DIA[d]}: los turnos se solapan.`;
  }
  return null;
}

const hhmm = (s: string) => s.replace(/^0/, "");

export function horarioATexto(h: Horario): string {
  const clave = (d: Dia) => (h[d]?.length ? h[d].map((t) => `${hhmm(t.desde)} a ${hhmm(t.hasta)}`).join(" y ") : "cerrado");
  const grupos: Array<{ dias: Dia[]; v: string }> = [];
  for (const d of DIAS) {
    const v = clave(d);
    const ultimo = grupos[grupos.length - 1];
    if (ultimo && ultimo.v === v) ultimo.dias.push(d);
    else grupos.push({ dias: [d], v });
  }
  if (grupos.every((g) => g.v === "cerrado")) return "";
  return grupos
    .map((g) => {
      const n = (d: Dia) => NOMBRE_DIA[d];
      const etiqueta = g.dias.length === 1 ? n(g.dias[0]!) : g.dias.length === 2 ? `${n(g.dias[0]!)} y ${n(g.dias[1]!)}` : `${n(g.dias[0]!)} a ${n(g.dias[g.dias.length - 1]!)}`;
      return `${etiqueta} ${g.v}`;
    })
    .join("; ");
}

const FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/;

/** El QR está vigente si tiene archivo, titular y fecha AAAA-MM-DD >= hoy. */
/** Día (AAAA-MM-DD) en Bolivia: UTC-4 fijo. Con la hora UTC el día cambiaría a las 20:00. */
export const diaBolivia = (t: Date): string => new Date(t.getTime() - 4 * 3_600_000).toISOString().slice(0, 10);

export function qrEstaVigente(qr: { clave?: string | null; titular?: string | null; vigenteHasta?: string | null }, hoyIso: string): boolean {
  return !!qr.clave && !!qr.titular?.trim() && !!qr.vigenteHasta && FECHA_ISO.test(qr.vigenteHasta) && qr.vigenteHasta >= hoyIso;
}

/** Avisa si el QR vence dentro de los próximos 7 días (inclusive). */
export function qrVencePronto(vigenteHasta: string | null | undefined, ahora: Date): boolean {
  if (!vigenteHasta || !FECHA_ISO.test(vigenteHasta)) return false;
  const hoyIso = diaBolivia(ahora);
  if (vigenteHasta < hoyIso) return false;
  const limite = diaBolivia(new Date(ahora.getTime() + 7 * 86_400_000));
  return vigenteHasta <= limite;
}

export interface EstadoListoParaVender {
  readonly listo: boolean;
  readonly faltantes: string[];
  readonly qrPorVencer: boolean;
}

export function evaluarListoParaVender(p: {
  nombre: string;
  qrVigente: boolean;
  qrPorVencer: boolean;
  productosPublicados: number;
  tienePoliticaReembolso: boolean;
}): EstadoListoParaVender {
  const faltantes: string[] = [];
  if (p.nombre.trim().length < 2) faltantes.push("Nombre del negocio");
  if (!p.qrVigente) faltantes.push("QR de pago vigente");
  if (p.productosPublicados < 1) faltantes.push("Al menos un producto publicado con precio");
  if (!p.tienePoliticaReembolso) faltantes.push("Política de reembolso publicada");
  return { listo: faltantes.length === 0, faltantes, qrPorVencer: p.qrPorVencer };
}
