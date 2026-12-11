import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "vitest";

/**
 * Guardianes de arquitectura (fitness functions): leen los `import` y los `package.json` y fallan si un
 * módulo depende de otro que no debe. Así los límites no dependen solo de la disciplina.
 */
const RAIZ = join(import.meta.dirname, "..");

function archivos(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (n === "node_modules") return [];
    return statSync(p).isDirectory() ? archivos(p) : /\.(ts|tsx|mjs)$/.test(n) ? [p] : [];
  });
}
const importsDe = (codigo: string): string[] => [
  ...[...codigo.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\s+from\s+)?["']([^"']+)["']/g)].map((m) => m[1]!),
  ...[...codigo.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]!),
];
const fuente = (pieza: string) => archivos(join(RAIZ, pieza, "src"));
const conImports = (pieza: string) =>
  fuente(pieza).flatMap((f) => importsDe(readFileSync(f, "utf8")).map((modulo) => ({ f: relative(RAIZ, f), modulo })));
const sinComentarios = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** Resuelve un import relativo a la carpeta de primer nivel dentro de `src` de su pieza (p. ej. "dominio"). */
const capaDe = (f: string, modulo: string, pieza: string): string | null => {
  if (!modulo.startsWith(".")) return null;
  const abs = join(RAIZ, f, "..", modulo);
  const rel = relative(join(RAIZ, pieza, "src"), abs).split(/[\\/]/);
  return rel[0] === ".." ? "(fuera de src)" : (rel[0] ?? null);
};

describe("las piezas no se importan entre sí", () => {
  test("gestion no importa validador, ni sdk, ni las herramientas de prueba", () => {
    for (const { f, modulo } of conImports("gestion")) {
      expect(modulo, f).not.toMatch(/validador|@plataforma\/(validador|sdk)|herramientas/);
    }
  });
  test("validador no importa gestion, ni sdk, ni las herramientas de prueba", () => {
    for (const { f, modulo } of conImports("validador")) {
      expect(modulo, f).not.toMatch(/gestion|@plataforma\/(gestion|sdk)|herramientas/);
    }
  });
  test("contratos no depende de nada del workspace ni de base de datos (solo zod y Node)", () => {
    for (const { f, modulo } of conImports("contratos")) {
      expect(modulo.startsWith(".") || modulo === "zod" || modulo.startsWith("node:"), `${f} importa "${modulo}"`).toBe(true);
    }
  });
  test("sdk solo conoce contratos, jose y Node: nunca gestion ni validador ni base de datos", () => {
    for (const { f, modulo } of conImports("sdk")) {
      expect(modulo, f).not.toMatch(/gestion|validador|drizzle|postgres|herramientas/);
    }
  });
  test.each(["gestion", "validador"])("%s: package.json no declara al otro servicio como dependencia", (pieza) => {
    const otro = pieza === "gestion" ? "validador" : "gestion";
    const pkg = JSON.parse(readFileSync(join(RAIZ, pieza, "package.json"), "utf8"));
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(deps).not.toContain(`@plataforma/${otro}`);
    expect(deps).not.toContain("@plataforma/sdk");
  });
});

describe.each(["gestion", "validador"])("capas internas de %s", (pieza) => {
  test("el dominio es puro: solo importa archivos de su propia carpeta", () => {
    const dir = join(RAIZ, pieza, "src", "dominio");
    const lista = archivos(dir);
    expect(lista.length).toBeGreaterThan(0); // un guardián sobre una carpeta vacía no vigila nada
    for (const f of lista) {
      for (const m of importsDe(readFileSync(f, "utf8"))) {
        expect(m, `${relative(RAIZ, f)} importa "${m}"`).toMatch(/^\.\/[\w-]+\.ts$/);
      }
    }
  });
  test("el dominio no usa reloj, azar ni E/S: todo entra por parámetros", () => {
    const prohibido = [/Date\.now\(/, /new Date\(\s*\)/, /Math\.random\(/, /\bprocess\./, /\bfetch\(/, /\brequire\(/, /console\./, /\bcrypto\./];
    for (const f of archivos(join(RAIZ, pieza, "src", "dominio"))) {
      const src = sinComentarios(readFileSync(f, "utf8"));
      for (const re of prohibido) expect(src, `${relative(RAIZ, f)} usa ${re}`).not.toMatch(re);
    }
  });
  test("la capa de datos puede usar el dominio, pero el dominio nunca usa la capa de datos", () => {
    for (const { f, modulo } of conImports(pieza)) {
      if (!f.includes(`${pieza}/src/dominio/`)) continue;
      expect(capaDe(f, modulo, pieza), f).toBe("dominio");
    }
  });
});

describe("cadenas de conexión independientes por servicio", () => {
  test("gestion solo lee GESTION_*; validador solo lee VALIDADOR_* (ninguno lee la cadena del otro)", () => {
    for (const f of fuente("gestion")) expect(readFileSync(f, "utf8"), f).not.toMatch(/VALIDADOR_DATABASE_URL|VALIDADOR_DB_POOL/);
    for (const f of fuente("validador")) expect(readFileSync(f, "utf8"), f).not.toMatch(/GESTION_DATABASE_URL|GESTION_DB_POOL/);
  });
  test("ningún servicio usa una DATABASE_URL genérica compartida", () => {
    for (const pieza of ["gestion", "validador"]) {
      for (const f of fuente(pieza)) expect(sinComentarios(readFileSync(f, "utf8")), f).not.toMatch(/\bDATABASE_URL\b(?<!_DATABASE_URL)/);
    }
  });
  test("gestion no escribe en el esquema validacion y el validador no toca gestion", () => {
    for (const f of fuente("gestion")) expect(readFileSync(f, "utf8"), f).not.toMatch(/validacion\./);
    for (const f of fuente("validador")) expect(readFileSync(f, "utf8"), f).not.toMatch(/gestion\.(productos|vendedores|asignaciones|concesiones|auditoria|outbox)/);
  });
});

describe("sin secretos en el repositorio", () => {
  const SOSPECHOSO = [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bsk_(live|test)_[A-Za-z0-9]{10,}/, /postgres(ql)?:\/\/[^:\s$]+:[^@\s$]{3,}@/];
  test("ningún archivo versionable contiene claves privadas ni cadenas de conexión con contraseña", () => {
    const todos = ["contratos", "gestion", "validador", "sdk", "scripts", "herramientas", "docs"].flatMap((p) => archivos(join(RAIZ, p)));
    for (const f of [...todos, join(RAIZ, ".env.example")]) {
      if (!existsSync(f) || f.endsWith("guardianes-limites.test.ts")) continue;
      const src = readFileSync(f, "utf8");
      const esPrueba = /[\\/]tests[\\/]/.test(f); // los datos FALSOS de las pruebas (p. ej. una URL de ejemplo para comprobar que se oculta) no cuentan
      for (const re of SOSPECHOSO) {
        if (esPrueba && re.source.startsWith("postgres")) continue;
        expect(src, relative(RAIZ, f)).not.toMatch(re);
      }
    }
  });
  test(".env.example no trae valores (todas las variables van vacías o son números de configuración)", () => {
    const lineas = readFileSync(join(RAIZ, ".env.example"), "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l));
    expect(lineas.length).toBeGreaterThan(5);
    for (const l of lineas) expect(l, l).toMatch(/^[A-Z_]+=(\d+)?$/);
  });
});
