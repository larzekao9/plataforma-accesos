import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Orden de aplicación: roles → esquema gestion → esquema validacion → permisos. */
export const RAIZ = join(import.meta.dirname, "..");
export const ARCHIVOS_MIGRACION = [
  "gestion/migraciones/0000_roles.sql",
  "gestion/migraciones/0001_gestion.sql",
  "gestion/migraciones/0002_staff_e_idempotencia.sql",
  "gestion/migraciones/0003_producto_pin.sql",
  "gestion/migraciones/0004_limites_ritmo.sql",
  "gestion/migraciones/0005_ventas.sql",
  "gestion/migraciones/0006_en_vivo.sql",
  "validador/migraciones/0001_validacion.sql",
  "validador/migraciones/0002_validador_fase3.sql",
  "validador/migraciones/0003_limites_ritmo.sql",
  "gestion/migraciones/9999_grants.sql",
] as const;

export const leerMigracion = (ruta: string): string => readFileSync(join(RAIZ, ruta), "utf8");
