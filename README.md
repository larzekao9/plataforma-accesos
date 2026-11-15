# plataforma-accesos

Sistema separado de `microcurso` que decide quién puede entrar a qué producto digital.
Plan completo y estado: `docs/PLAN_ARQUITECTURA.md`.

| Pieza | Qué es | Esquema |
|---|---|---|
| `gestion/` | administrador y vendedor: asignaciones con cupo, emisión, auditoría | `gestion` |
| `validador/` | portal link+PIN, firma de tokens, validación | `validacion` |
| `contratos/` | Zod compartido: API, eventos del outbox, errores (`@plataforma/contratos`) | — |
| `sdk/` | verificación de tokens para los productos (fase 4) | — |

`gestion` y `validador` **no se importan entre sí**; solo comparten `contratos`. Cada uno tiene su propia cadena de conexión (`GESTION_DATABASE_URL`, `VALIDADOR_DATABASE_URL`) y su rol de Postgres (`rol_gestion`, `rol_validador`).

## Comandos
```bash
npm install
npm run typecheck      # tsc --noEmit
npm run lint           # eslint
npm test               # vitest (PGlite)
npm run verificar:sql  # migraciones, cupo atómico, auditoría, roles
npm run verificar      # todo lo anterior
```
Prueba de concurrencia con Postgres real (opcional en local, siempre en CI): apunta `TEST_DATABASE_URL` a un servidor de PRUEBAS (usuario con permiso para crear bases y roles; crea y borra una base temporal por ejecución). Sin esa variable solo corre la parte PGlite, que atiende de a una consulta.
```bash
TEST_DATABASE_URL=postgres://usuario@127.0.0.1:5432/postgres npm test
```
Variables de entorno: ver `.env.example` (sin valores reales; nunca subir claves).

## Estado
**Fase 1 (base): hecha.** Fases 2-4 pendientes; 5-7 requieren tu autorización. `microcurso` no se ha tocado.
