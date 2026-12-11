// Copia el SDK ya compilado a un proyecto consumidor (p. ej. microcurso) como paquete local versionado.
// Así el proyecto no depende de rutas fuera de su carpeta (CI y despliegue funcionan) ni de un registro de paquetes.
// Uso: pnpm run sdk:exportar ../microcurso/vendor/plataforma-sdk
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const destino = process.argv[2];
if (!destino) { console.error("Uso: pnpm run sdk:exportar <carpeta destino>"); process.exit(1); }
const raiz = join(import.meta.dirname, "..");
const gestor = process.env.npm_execpath;
if (!gestor) {
  throw new Error("Ejecutar mediante pnpm run sdk:exportar");
}
execFileSync(process.execPath, [gestor, "--filter", "@plataforma/sdk", "run", "build"], { cwd: raiz, stdio: "inherit" });

const sdk = join(raiz, "sdk");
const pkg = JSON.parse(readFileSync(join(sdk, "package.json"), "utf8"));
const salida = resolve(destino);
rmSync(salida, { recursive: true, force: true });
mkdirSync(salida, { recursive: true });
cpSync(join(sdk, "dist"), join(salida, "dist"), { recursive: true });
cpSync(join(sdk, "README.md"), join(salida, "README.md"));
writeFileSync(join(salida, "package.json"), JSON.stringify({
  name: pkg.name, version: pkg.version, description: pkg.description, type: "module",
  main: pkg.main, types: pkg.types, exports: pkg.exports, files: ["dist", "README.md"], dependencies: pkg.dependencies,
}, null, 2) + "\n");
console.log(`SDK ${pkg.version} copiado a ${salida}`);
