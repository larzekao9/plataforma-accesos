# plataforma-accesos

Sistema separado de `microcurso` que decide quién puede entrar a qué producto digital.
Plan completo y estado: `docs/PLAN_ARQUITECTURA.md`.

| Pieza | Qué es | Esquema |
|---|---|---|
| `gestion/` | administrador y vendedor: panel Next.js + API, asignaciones con cupo, emisión, auditoría, outbox | `gestion` |
| `validador/` | API Hono: portal link+PIN, firma Ed25519 + JWKS, receptor de eventos, `/v1/validar` | `validacion` |
| `contratos/` | Zod compartido: API, eventos del outbox, errores, cripto de hashes/firmas (`@plataforma/contratos`) | — |
| `sdk/` | verificación de tokens para los productos (JWKS en caché, stale-if-error, circuit breaker) y un producto de prueba | — |

`gestion` y `validador` **no se importan entre sí**; solo comparten `contratos`. Cada uno tiene su propia cadena de conexión (`GESTION_DATABASE_URL`, `VALIDADOR_DATABASE_URL`) y su rol de Postgres (`rol_gestion`, `rol_validador`).

## Comandos
```bash
npm install
npm run verificar      # typecheck + lint + pruebas + verificación SQL
npm test               # vitest (PGlite)
```
Prueba de concurrencia con Postgres real (siempre en CI): apunta `TEST_DATABASE_URL` a un servidor de PRUEBAS (usuario que pueda crear bases y roles; crea y borra una base temporal por ejecución). Sin esa variable solo corre la parte PGlite, que atiende de a una consulta.

## Desarrollo local
```bash
npm run db:local                                  # Postgres local (.data/pg), migraciones, usuarios y .env.local
npm run admin:crear -- admin "Tu nombre"          # crea el administrador (muestra la contraseña una vez)
npm run dev:gestion                               # panel en http://localhost:3000
npm run dev:validador                             # portal y API en http://localhost:3001
npm run apikey:crear -- <slug>                    # API key de un producto (se muestra una vez)
npm run claves:rotar                              # rota la clave de firma
npm run db:local:detener
```
`db:local` escribe contraseñas aleatorias en `gestion/.env.local` y `validador/.env.local` (ignorados por git). Plantilla de variables: `.env.example` (sin valores).

## Estado
**Fases 1 a 4 hechas (base, gestion, validador, sdk + producto de prueba).** Las fases 5-7 (conectar microcurso, migración, endurecimiento) requieren tu autorización. `microcurso` no se ha tocado.
