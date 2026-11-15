import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, test } from "vitest";

/**
 * Guardianes de capas DENTRO de `gestion/src`: el flujo de dependencias es de abajo hacia arriba
 *   dominio ← datos ← auditoria ← casos-uso ← publicador / web ← app
 * Si alguien importa "hacia arriba" (p. ej. el dominio usando la base de datos, o un componente del navegador
 * importando código de servidor), el test falla.
 */
const SRC = join(import.meta.dirname, "..", "gestion", "src");

const PERMITIDO: Record<string, string[]> = {
  dominio: ["dominio"],
  config: ["config"],
  registro: ["registro"],
  datos: ["datos", "dominio"],
  seguridad: ["seguridad", "dominio"],
  auditoria: ["auditoria", "datos"],
  "casos-uso": ["casos-uso", "dominio", "datos", "auditoria", "seguridad", "config"],
  publicador: ["publicador", "dominio", "datos", "registro"],
  web: ["web", "casos-uso", "dominio", "datos", "seguridad", "config", "registro", "publicador"],
  componentes: ["componentes"],
  app: ["app", "web", "componentes"],
};

function archivos(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? archivos(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}
const importsDe = (c: string): string[] =>
  [...c.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\s+from\s+)?["']([^"']+)["']/g)].map((m) => m[1]!);
const capa = (abs: string) => relative(SRC, abs).split(/[\\/]/)[0]!;

describe("capas de gestion/src", () => {
  const todos = archivos(SRC);
  test("hay código que vigilar y cada carpeta está declarada", () => {
    expect(todos.length).toBeGreaterThan(20);
    for (const f of todos) expect(Object.keys(PERMITIDO), relative(SRC, f)).toContain(capa(f));
  });

  test("ningún archivo importa una capa que no le corresponde", () => {
    for (const f of todos) {
      for (const m of importsDe(readFileSync(f, "utf8"))) {
        if (!m.startsWith(".")) continue;
        const destino = resolve(dirname(f), m);
        expect(PERMITIDO[capa(f)], `${relative(SRC, f)} importa "${m}"`).toContain(capa(destino));
      }
    }
  });

  test("el navegador no recibe código de servidor: los componentes solo importan react y su propia carpeta", () => {
    for (const f of todos.filter((x) => capa(x) === "componentes" || x.endsWith("page.tsx"))) {
      for (const m of importsDe(readFileSync(f, "utf8"))) {
        const ok = m === "react" || m === "next" || m.startsWith("next/") || m.endsWith("componentes/api") || m.endsWith("componentes/panel") || m.startsWith("./") || m.endsWith(".css");
        expect(ok, `${relative(SRC, f)} importa "${m}"`).toBe(true);
      }
    }
  });

  test("cada route.ts de la API es una línea que re-exporta una función de web/rutas", () => {
    const rutas = todos.filter((f) => f.endsWith("route.ts"));
    expect(rutas.length).toBeGreaterThanOrEqual(12);
    for (const f of rutas) {
      const src = readFileSync(f, "utf8");
      expect(src, relative(SRC, f)).toMatch(/from "(\.\.\/)+web\/rutas"/);
      expect(src, relative(SRC, f)).not.toMatch(/datos|drizzle|casos-uso/);
    }
  });

  test("toda ruta pasa por `manejar` (no hay endpoints sin límite de ritmo, sesión y errores unificados)", () => {
    const src = readFileSync(join(SRC, "web", "rutas.ts"), "utf8");
    const definiciones = [...src.matchAll(/:\s*m\(\{/g)].length;
    expect(definiciones).toBeGreaterThanOrEqual(16);
    // ninguna ruta se define como función suelta saltándose `manejar`
    expect(src).not.toMatch(/async\s*\(req(uest)?[:,)]/);
  });

  test("el código del servicio no escribe con console.* (usa el logger estructurado)", () => {
    for (const f of todos) {
      if (!existsSync(f)) continue;
      expect(readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, ""), relative(SRC, f)).not.toMatch(/\bconsole\.(log|info|warn|error|debug)\(/);
    }
  });
});
