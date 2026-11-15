/**
 * Métricas en memoria con salida en formato Prometheus (texto). Común a los dos servicios.
 * Por instancia: en serverless cada instancia expone las suyas; el recolector las suma. NUNCA llevan datos sensibles:
 * las etiquetas son rutas como patrón (`/a/:token`), códigos de estado y resultados, jamás ids de personas ni tokens.
 */
type Etiquetas = Record<string, string>;
const clave = (e: Etiquetas) => Object.keys(e).sort().map((k) => `${k}="${e[k]!.replace(/[\\"\n]/g, "_")}"`).join(",");

const LATENCIAS_SEGUNDOS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

export function crearMetricas(prefijo: string) {
  const contadores = new Map<string, Map<string, number>>();
  const histogramas = new Map<string, Map<string, { cubos: number[]; suma: number; n: number }>>();
  const ayudas = new Map<string, string>();

  return {
    contar(nombre: string, etiquetas: Etiquetas = {}, valor = 1, ayuda?: string): void {
      if (ayuda) ayudas.set(nombre, ayuda);
      const m = contadores.get(nombre) ?? new Map<string, number>();
      contadores.set(nombre, m);
      const k = clave(etiquetas);
      m.set(k, (m.get(k) ?? 0) + valor);
    },
    observar(nombre: string, segundos: number, etiquetas: Etiquetas = {}): void {
      const h = histogramas.get(nombre) ?? new Map();
      histogramas.set(nombre, h);
      const k = clave(etiquetas);
      const e = h.get(k) ?? { cubos: LATENCIAS_SEGUNDOS.map(() => 0), suma: 0, n: 0 };
      h.set(k, e);
      LATENCIAS_SEGUNDOS.forEach((l, i) => { if (segundos <= l) e.cubos[i]!++; });
      e.suma += segundos; e.n++;
    },
    /** `extra`: gauges calculados al consultar (p. ej. el atraso del outbox, que sale de la base). */
    texto(extra: Record<string, number | { valor: number; ayuda?: string }> = {}): string {
      const l: string[] = [];
      for (const [n, m] of contadores) {
        if (ayudas.has(n)) l.push(`# HELP ${prefijo}_${n} ${ayudas.get(n)}`);
        l.push(`# TYPE ${prefijo}_${n} counter`);
        for (const [k, v] of m) l.push(`${prefijo}_${n}${k ? `{${k}}` : ""} ${v}`);
      }
      for (const [n, h] of histogramas) {
        l.push(`# TYPE ${prefijo}_${n} histogram`);
        for (const [k, e] of h) {
          const pre = k ? `${k},` : "";
          LATENCIAS_SEGUNDOS.forEach((le, i) => l.push(`${prefijo}_${n}_bucket{${pre}le="${le}"} ${e.cubos[i]}`));
          l.push(`${prefijo}_${n}_bucket{${pre}le="+Inf"} ${e.n}`, `${prefijo}_${n}_sum${k ? `{${k}}` : ""} ${e.suma}`, `${prefijo}_${n}_count${k ? `{${k}}` : ""} ${e.n}`);
        }
      }
      for (const [n, v] of Object.entries(extra)) {
        const { valor, ayuda } = typeof v === "number" ? { valor: v, ayuda: undefined } : v;
        if (ayuda) l.push(`# HELP ${prefijo}_${n} ${ayuda}`);
        l.push(`# TYPE ${prefijo}_${n} gauge`, `${prefijo}_${n} ${valor}`);
      }
      return l.join("\n") + "\n";
    },
  };
}
export type Metricas = ReturnType<typeof crearMetricas>;
