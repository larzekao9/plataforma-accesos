/**
 * Límite de ritmo en memoria (ventana fija), común a los dos servicios. Sirve contra ráfagas sobre UNA instancia; en
 * serverless cada instancia cuenta por separado, así que NO sustituye a los bloqueos que viven en la base ni a un límite
 * en el borde (Vercel Firewall). La hora entra por parámetro.
 */
export interface ReglaRitmo { readonly max: number; readonly ventanaSegundos: number }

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
