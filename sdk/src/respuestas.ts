// Lectura defensiva de las respuestas del validador (sin dependencias: el SDK solo necesita `jose`).
import type { MotivoNoValido } from "./tipos.ts";

const MOTIVOS = new Set<string>(["vencido", "suspendido", "revocado", "invalido"]);
const esObjeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const esEntero = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);

export type RespuestaValidar =
  | { valido: true; sub: string; exp: number; version_sesion: number }
  | { valido: false; motivo: MotivoNoValido };
export type RespuestaRenovar =
  | { renovado: true; token: string; exp: number; version_sesion: number }
  | { renovado: false; motivo: MotivoNoValido };

export function leerValidar(v: unknown): RespuestaValidar | null {
  if (!esObjeto(v)) return null;
  if (v.valido === true && typeof v.sub === "string" && esEntero(v.exp) && esEntero(v.version_sesion)) return { valido: true, sub: v.sub, exp: v.exp, version_sesion: v.version_sesion };
  if (v.valido === false && typeof v.motivo === "string" && MOTIVOS.has(v.motivo)) return { valido: false, motivo: v.motivo as MotivoNoValido };
  return null;
}

export function leerRenovar(v: unknown): RespuestaRenovar | null {
  if (!esObjeto(v)) return null;
  if (v.renovado === true && typeof v.token === "string" && v.token.length >= 20 && esEntero(v.exp) && esEntero(v.version_sesion)) return { renovado: true, token: v.token, exp: v.exp, version_sesion: v.version_sesion };
  if (v.renovado === false && typeof v.motivo === "string" && MOTIVOS.has(v.motivo)) return { renovado: false, motivo: v.motivo as MotivoNoValido };
  return null;
}

const ERRORES_ENTRAR = new Set<string>(["credenciales", "bloqueado", "suspendido", "revocado", "vencido"]);
export type RespuestaEntrar =
  | { ok: true; token: string; exp: number }
  | { ok: false; error: "credenciales" | "suspendido" | "revocado" | "vencido" }
  | { ok: false; error: "bloqueado"; minutos: number };

export function leerEntrar(v: unknown): RespuestaEntrar | null {
  if (!esObjeto(v)) return null;
  if (v.ok === true && typeof v.token === "string" && v.token.length >= 20 && esEntero(v.exp)) return { ok: true, token: v.token, exp: v.exp };
  if (v.ok === false && typeof v.error === "string" && ERRORES_ENTRAR.has(v.error)) {
    if (v.error === "bloqueado") return { ok: false, error: "bloqueado", minutos: esEntero(v.minutos) && v.minutos > 0 ? v.minutos : 1 };
    return { ok: false, error: v.error as "credenciales" | "suspendido" | "revocado" | "vencido" };
  }
  return null;
}
