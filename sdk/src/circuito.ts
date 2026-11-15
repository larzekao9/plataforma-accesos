// Circuit breaker para llamadas al validador (fetch del JWKS).
// Estados: cerrado (normal) → abierto (fallando, se rechaza rápido) → medio_abierto (prueba una sola vez).

export type EstadoCircuito = "cerrado" | "abierto" | "medio_abierto";

interface OpcionesCircuito {
  /** Fallos consecutivos antes de abrir el circuito. */
  readonly umbralFallos?: number;
  /** Segundos que el circuito permanece abierto antes de pasar a medio_abierto. */
  readonly tiempoAbiertoSegundos?: number;
  readonly ahora?: () => Date;
}

export function crearCircuito(opts: OpcionesCircuito = {}) {
  const umbral = opts.umbralFallos ?? 5;
  const tiempoAbiertoMs = (opts.tiempoAbiertoSegundos ?? 30) * 1000;
  const ahora = opts.ahora ?? (() => new Date());

  let estado: EstadoCircuito = "cerrado";
  let fallosConsecutivos = 0;
  let abiertoHasta = 0;
  let medioAbiertoUsado = false;

  return {
    /** Estado actual del circuito. */
    leer(): EstadoCircuito {
      const t = ahora().getTime();
      if (estado === "abierto" && t >= abiertoHasta) {
        estado = "medio_abierto";
        medioAbiertoUsado = false;
      }
      return estado;
    },

    /** ¿Se permite intentar una llamada ahora? */
    puedeEjecutar(): boolean {
      const s = this.leer();
      if (s === "cerrado") return true;
      if (s === "medio_abierto" && !medioAbiertoUsado) return true;
      return false;
    },

    /** Registra una llamada exitosa: cierra el circuito y resetea contadores. */
    registrarExito(): void {
      estado = "cerrado";
      fallosConsecutivos = 0;
      medioAbiertoUsado = false;
    },

    /** Registra un fallo: cuenta fallos y abre el circuito si se supera el umbral. */
    registrarFallo(): void {
      fallosConsecutivos++;
      if (estado === "medio_abierto" || fallosConsecutivos >= umbral) {
        estado = "abierto";
        abiertoHasta = ahora().getTime() + tiempoAbiertoMs;
        medioAbiertoUsado = false;
      }
    },

    /** Marca que el intento de medio_abierto ya se consumió (evita reintentos dentro del mismo intervalo). */
    consumirIntentoMedioAbierto(): void {
      medioAbiertoUsado = true;
    },
  };
}

export type Circuito = ReturnType<typeof crearCircuito>;
