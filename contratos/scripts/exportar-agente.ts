/**
 * Escribe el contrato plataforma ⇄ agente como JSON Schema, para que el agente (Python) pruebe contra él.
 * Uso: pnpm contrato:agente [ruta de salida]
 */
import { writeFileSync } from "node:fs";
import { z } from "zod";
import * as agente from "../src/agente.ts";

const salida = process.argv[2] ?? "../agente-ventas/contracts/agente-api-v1.schema.json";
const defs: Record<string, unknown> = {};
for (const [nombre, valor] of Object.entries(agente).sort(([a], [b]) => (a < b ? -1 : 1))) {
  if (!/^(Entrada|Salida)\w+Schema$/.test(nombre) || !(valor instanceof z.ZodType)) continue;
  const io = nombre.startsWith("Entrada") ? "input" : "output";
  defs[nombre.replace(/Schema$/, "")] = z.toJSONSchema(valor, { unrepresentable: "any", io });
}
writeFileSync(salida, `${JSON.stringify({
  $schema: "https://json-schema.org/draft/2020-12/schema", title: "Agente API v1", $defs: defs,
}, null, 2)}\n`);
process.stdout.write(`${Object.keys(defs).length} esquemas en ${salida}\n`);
