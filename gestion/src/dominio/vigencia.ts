import { fallo, ok, type Resultado } from "./resultado.ts";

// Vigencia que define el PRODUCTO. Microcurso será "vitalicia" (sin vencimiento).
export type PoliticaVigencia = { readonly tipo: "vitalicia" } | { readonly tipo: "dias"; readonly dias: number };

const MS_DIA = 24 * 60 * 60 * 1000;

/** null = no vence nunca. */
export function calcularVencimiento(
  politica: PoliticaVigencia,
  ahora: Date,
): Resultado<Date | null, "DIAS_INVALIDOS"> {
  if (politica.tipo === "vitalicia") return ok(null);
  if (!Number.isInteger(politica.dias) || politica.dias <= 0) return fallo("DIAS_INVALIDOS");
  return ok(new Date(ahora.getTime() + politica.dias * MS_DIA));
}

export const estaVencida = (vence: Date | null, ahora: Date): boolean =>
  vence !== null && ahora.getTime() >= vence.getTime();
