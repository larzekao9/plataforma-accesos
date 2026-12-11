# plataforma-accesos

Sistema separado de `microcurso` que decide quién puede entrar a qué producto digital.
**Cómo funciona todo y cómo conectar un producto: `docs/GUIA_COMPLETA.md`** · verlo funcionar: `docs/PRUEBA_LOCAL.md` · rediseño del front (Stitch, ya implementado): `docs/HANDOFF_PANEL.md` y `docs/diseno-stitch/` · operación y emergencias: `docs/RUNBOOK.md` · decisiones y estado por fase: `docs/PLAN_ARQUITECTURA.md`.

| Pieza | Qué es | Esquema |
|---|---|---|
| `gestion/` | administrador y vendedor: panel Next.js + API, asignaciones con cupo, emisión, auditoría, outbox | `gestion` |
| `validador/` | API Hono: portal link+PIN, firma Ed25519 + JWKS, receptor de eventos, `/v1/validar` | `validacion` |
| `contratos/` | Zod compartido: API, eventos del outbox, errores, cripto de hashes/firmas (`@plataforma/contratos`) | — |
| `sdk/` | verificación de tokens para los productos (JWKS en caché, stale-if-error, circuit breaker) y un producto de prueba | — |

`gestion` y `validador` **no se importan entre sí**; solo comparten `contratos`. Cada uno tiene su propia cadena de conexión (`GESTION_DATABASE_URL`, `VALIDADOR_DATABASE_URL`) y su rol de Postgres (`rol_gestion`, `rol_validador`).

## Comandos
```bash
pnpm install
pnpm run verificar      # typecheck + lint + pruebas + verificación SQL
pnpm test               # vitest (PGlite)
```
Prueba de concurrencia con Postgres real (siempre en CI): apunta `TEST_DATABASE_URL` a un servidor de PRUEBAS (usuario que pueda crear bases y roles; crea y borra una base temporal por ejecución). Sin esa variable solo corre la parte PGlite, que atiende de a una consulta.

## Verlo funcionar
Guía paso a paso con ejemplos: **`docs/PRUEBA_LOCAL.md`** (`pnpm run db:local` → `pnpm run demo:preparar` → levantar servicios).

## Desarrollo local
```bash
pnpm run db:local                                  # Postgres local (.data/pg), migraciones, usuarios y .env.local
pnpm run admin:crear admin "Tu nombre"          # crea el administrador (muestra la contraseña una vez)
pnpm run dev:gestion                               # panel en http://localhost:3100
pnpm run demo:preparar                             # usuarios, producto y llave de la demo
pnpm run outbox:local                              # entrega los eventos de gestion al validador
pnpm run dev:validador                             # portal y API en http://localhost:3001
pnpm run apikey:crear <slug>                    # API key de un producto (se muestra una vez)
pnpm run claves:rotar                              # rota la clave de firma (-- --emergencia <kid>: retiro inmediato)
pnpm run migrar importar|verificar --pglite|--origen …   # fase 6: migrar accesos desde microcurso
pnpm run carga --url … --api-key … --jwt …      # prueba de carga del validador
pnpm run sdk:exportar ../microcurso/vendor/plataforma-sdk   # copia el SDK compilado a un producto
pnpm run db:local:detener
```
`db:local` escribe contraseñas aleatorias en `gestion/.env.local` y `validador/.env.local` (ignorados por git). Plantilla de variables: `.env.example` (sin valores).

## Estado
**Fases 1 a 7 hechas y probadas en local.** Falta el despliegue real (Neon/Vercel) y el corte en producción: ver `docs/RUNBOOK.md`. `microcurso` no se ha tocado.
