import { test } from "vitest";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Guardianes: el dominio debe seguir siendo puro. Si alguien rompe la regla, el test falla.
const DIR = join(import.meta.dirname, "..", "src", "dominio");
const archivos = readdirSync(DIR).filter((f) => f.endsWith(".ts"));

test("hay archivos de dominio que vigilar", () => {
  assert.ok(archivos.length >= 5);
});

test("el dominio solo importa archivos de su propia carpeta (sin paquetes, sin node:, sin otras capas)", () => {
  for (const f of archivos) {
    const src = readFileSync(join(DIR, f), "utf8");
    for (const m of src.matchAll(/(?:import|export)\s[^;]*?from\s+["']([^"']+)["']/g)) {
      assert.match(m[1]!, /^\.\/[\w-]+\.ts$/, `${f} importa "${m[1]}" (el dominio solo puede importar ./*.ts)`);
    }
  }
});

test("el dominio no usa reloj, azar ni E/S: todo entra por parámetros", () => {
  const prohibido = [/Date\.now\(/, /new Date\(\s*\)/, /Math\.random\(/, /\bprocess\./, /\bfetch\(/, /\brequire\(/, /console\./];
  for (const f of archivos) {
    const src = readFileSync(join(DIR, f), "utf8");
    for (const re of prohibido) assert.doesNotMatch(src, re, `${f} usa ${re}`);
  }
});
