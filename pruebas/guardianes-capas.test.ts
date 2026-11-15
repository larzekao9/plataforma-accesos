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

  test("el navegador no recibe código de servidor: los componentes solo importan react, íconos, next y su propia carpeta", () => {
    for (const f of todos.filter((x) => capa(x) === "componentes" || x.endsWith("page.tsx"))) {
      for (const m of importsDe(readFileSync(f, "utf8"))) {
        const propio = m.startsWith(".") && capa(resolve(dirname(f), m)) === "componentes";
        const ok = m === "react" || m === "lucide-react" || m === "next" || m.startsWith("next/") || m.endsWith(".css") || propio;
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

// ───────── validador ─────────
const SRC_V = join(import.meta.dirname, "..", "validador", "src");
const PERMITIDO_V: Record<string, string[]> = {
  dominio: ["dominio"],
  config: ["config"],
  datos: ["datos", "dominio"],
  seguridad: ["seguridad"],
  "casos-uso": ["casos-uso", "dominio", "datos", "seguridad", "config"],
  web: ["web", "casos-uso", "dominio", "seguridad", "config", "datos"],
  ".": ["web", "casos-uso", "dominio", "config", "datos"], // servidor.ts (entrada Node)
};
const capaV = (abs: string) => { const p = relative(SRC_V, abs).split(/[\\/]/); return p.length === 1 ? "." : p[0]!; };

describe("capas de validador/src", () => {
  const todos = archivos(SRC_V);
  test("hay código que vigilar y cada carpeta está declarada", () => {
    expect(todos.length).toBeGreaterThan(15);
    for (const f of todos) expect(Object.keys(PERMITIDO_V), relative(SRC_V, f)).toContain(capaV(f));
  });
  test("ningún archivo importa una capa que no le corresponde (dominio ← datos ← casos-uso ← web)", () => {
    for (const f of todos) {
      for (const m of importsDe(readFileSync(f, "utf8"))) {
        if (!m.startsWith(".")) continue;
        expect(PERMITIDO_V[capaV(f)], `${relative(SRC_V, f)} importa "${m}"`).toContain(capaV(resolve(dirname(f), m)));
      }
    }
  });
  test("las claves y los tokens viven solo en seguridad/ y casos-uso/: el dominio y la web no tocan jose ni node:crypto", () => {
    for (const f of todos.filter((x) => ["dominio", "web"].includes(capaV(x)))) {
      for (const m of importsDe(readFileSync(f, "utf8"))) expect(m, relative(SRC_V, f)).not.toMatch(/^(jose|node:crypto|crypto)$/);
    }
  });
  test("el validador no importa nada de gestion (ni su base, ni sus casos de uso): solo comparte contratos", () => {
    for (const f of [...todos, ...archivos(join(SRC_V, "..", "api"))]) {
      for (const m of importsDe(readFileSync(f, "utf8"))) expect(m, relative(SRC_V, f)).not.toMatch(/gestion/);
    }
  });
  test("el código del validador no escribe con console.* (logger estructurado)", () => {
    for (const f of todos) expect(readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, ""), relative(SRC_V, f)).not.toMatch(/\bconsole\.(log|info|warn|error|debug)\(/);
  });
  test("el token del enlace nunca se registra: el log usa la ruta como patrón (routePath), no la URL", () => {
    const app = readFileSync(join(SRC_V, "web", "app.ts"), "utf8");
    expect(app).toContain("c.req.routePath");
    expect(app).not.toMatch(/log[^;]*c\.req\.(url|path)\b/);
  });
});

// ───────── sdk ─────────
describe("sdk", () => {
  const SRC_S = join(import.meta.dirname, "..", "sdk");
  const fuentes = [...archivos(join(SRC_S, "src")), ...archivos(join(SRC_S, "ejemplo"))];
  test("el SDK solo depende de jose y Node (autónomo): nunca de gestion, validador ni bases de datos", () => {
    expect(fuentes.length).toBeGreaterThan(5);
    for (const f of fuentes) {
      for (const m of importsDe(readFileSync(f, "utf8"))) {
        const ok = m.startsWith(".") || m === "jose" || m.startsWith("node:") || m === "@hono/node-server";
        expect(ok, `${relative(SRC_S, f)} importa "${m}"`).toBe(true);
      }
    }
  });
  test("el código del SDK (no el ejemplo) no usa console.* ni lee variables de entorno: toda la configuración entra por parámetro", () => {
    for (const f of archivos(join(SRC_S, "src"))) {
      const src = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      expect(src, relative(SRC_S, f)).not.toMatch(/\bconsole\.|process\.env/);
    }
  });
  test("la API key no se imprime ni se incluye en mensajes de error del SDK", () => {
    for (const f of archivos(join(SRC_S, "src"))) expect(readFileSync(f, "utf8"), relative(SRC_S, f)).not.toMatch(/(throw new Error|Error)\([^)]*apiKey\}/);
  });
});
