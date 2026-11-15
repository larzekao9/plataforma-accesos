/**
 * Límite de ritmo por IP en memoria (ventana fija). Sirve contra ráfagas sobre UNA instancia; en serverless cada
 * instancia cuenta por separado, así que NO sustituye al bloqueo por usuario del login (que vive en la base) ni
 * a un límite en el borde (Vercel Firewall). La hora entra por parámetro.
 */
export interface ReglaRitmo { readonly max: number; readonly ventanaSegundos: number }
export const REGLAS_RITMO = {
  login: { max: 10, ventanaSegundos: 60 },
  escritura: { max: 60, ventanaSegundos: 60 },
  lectura: { max: 240, ventanaSegundos: 60 },
  interno: { max: 600, ventanaSegundos: 60 },
} as const satisfies Record<string, ReglaRitmo>;

export function crearLimitador() {
  const cubos = new Map<string, { desde: number; n: number }>();
  return {
    /** Devuelve los segundos a esperar si se pasó del límite, o 0 si cabe. */
    consumir(clave: string, regla: ReglaRitmo, ahora: Date): number {
      const t = ahora.getTime();
      const c = cubos.get(clave);
      if (!c || t - c.desde >= regla.ventanaSegundos * 1000) {
        cubos.set(clave, { desde: t, n: 1 });
        if (cubos.size > 10_000) for (const [k, v] of cubos) if (t - v.desde >= 60_000) cubos.delete(k);
        return 0;
      }
      c.n++;
      return c.n > regla.max ? Math.max(1, Math.ceil((c.desde + regla.ventanaSegundos * 1000 - t) / 1000)) : 0;
    },
  };
}
export type Limitador = ReturnType<typeof crearLimitador>;

/** IP del cliente tras el proxy de Vercel: el primer valor de x-forwarded-for. Sin cabecera, "desconocida". */
export const ipDe = (req: Request): string => req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "desconocida";
