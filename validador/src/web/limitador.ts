import { sql } from "drizzle-orm";
import { crearLimitador, type Limitador, type ResultadoPersistenciaRitmo } from "@plataforma/contratos";
import type { Db } from "../datos/conexion.ts";

/** Limitador persistente y atómico: todas las instancias del validador comparten su PostgreSQL. */
export function crearLimitadorValidador(db: Db, secreto: string): Limitador {
  return crearLimitador(async (claveHash, ventanaSegundos): Promise<ResultadoPersistenciaRitmo> => {
    const resultado = await db.execute(sql`
      WITH purga AS (
        DELETE FROM validacion.limites_ritmo
        WHERE clave_hash IN (
          SELECT clave_hash
          FROM validacion.limites_ritmo
          WHERE expira_en < statement_timestamp()
            AND clave_hash <> ${claveHash}
          ORDER BY expira_en
          LIMIT 100
        )
        RETURNING clave_hash
      )
      INSERT INTO validacion.limites_ritmo AS actual
        (clave_hash, ventana_inicio, contador, expira_en)
      VALUES (
        ${claveHash},
        statement_timestamp(),
        1,
        statement_timestamp() + make_interval(secs => ${ventanaSegundos + 60})
      )
      ON CONFLICT (clave_hash) DO UPDATE SET
        ventana_inicio = CASE
          WHEN actual.ventana_inicio + make_interval(secs => ${ventanaSegundos}) <= statement_timestamp()
          THEN statement_timestamp() ELSE actual.ventana_inicio END,
        contador = CASE
          WHEN actual.ventana_inicio + make_interval(secs => ${ventanaSegundos}) <= statement_timestamp()
          THEN 1 ELSE actual.contador + 1 END,
        expira_en = CASE
          WHEN actual.ventana_inicio + make_interval(secs => ${ventanaSegundos}) <= statement_timestamp()
          THEN statement_timestamp() + make_interval(secs => ${ventanaSegundos + 60})
          ELSE actual.expira_en END
      RETURNING
        contador,
        GREATEST(1, CEIL(EXTRACT(EPOCH FROM (
          ventana_inicio + make_interval(secs => ${ventanaSegundos}) - statement_timestamp()
        )))::integer) AS espera_segundos
    `);
    const filas = Array.isArray(resultado)
      ? resultado
      : (resultado as unknown as { rows: Array<{ contador: number; espera_segundos: number }> }).rows;
    const fila = filas[0] as { contador: number; espera_segundos: number } | undefined;
    if (!fila) throw new Error("El limitador no devolvió el contador actualizado");
    return { contador: Number(fila.contador), esperaSegundos: Number(fila.espera_segundos) };
  }, secreto);
}
