import { errorApp } from "@plataforma/contratos";
import type { Db } from "../datos/conexion.ts";
import type { ConfigValidador } from "../config/index.ts";

export type Enviar = (url: string, init: { method: "POST"; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ status: number }>;

/** Cáscara imperativa del validador: reloj, base de datos y salida HTTP entran por aquí (las pruebas los reemplazan). */
export interface Deps {
  readonly db: Db;
  readonly config: ConfigValidador;
  readonly reloj: () => Date;
  readonly enviar: Enviar;
}

export const enviarPorDefecto: Enviar = (url, init) => fetch(url, init);

export function esViolacionUnica(e: unknown): boolean {
  const c = (x: unknown) => (typeof x === "object" && x !== null ? (x as { code?: string; cause?: unknown }) : {});
  return c(e).code === "23505" || c(c(e).cause).code === "23505";
}
export { errorApp };
