# Probar todo el sistema en tu computadora

Guía para **verlo funcionar con tus propios ojos**. Todo corre en local: nada sale a internet ni toca producción.

## Qué vas a levantar
| # | Qué | Puerto | Comando (carpeta) |
|---|---|---|---|
| 1 | Base de datos (Postgres local) | 54330 | `pnpm run db:local` (`plataforma-accesos`) |
| 2 | **validador** (portal del cliente, firma de tokens) | 3001 | `pnpm run dev:validador` (`plataforma-accesos`) |
| 3 | **gestion** (panel del administrador y del vendedor) | 3100 | `pnpm run dev:gestion` (`plataforma-accesos`) |
| 4 | Entrega de eventos gestion → validador | — | `pnpm run outbox:local` (`plataforma-accesos`) |
| 5 | **microcurso** (el producto) | 3000 | `pnpm run dev` (`microcurso`) |

```
 Vendedor ──(panel)──▶ gestion ──eventos firmados──▶ validador ◀──── Cliente (enlace + PIN)
                                    (paso 4)             │
                                                         └─ token ─▶ microcurso (abre su sesión y lo renueva solo)
```

## 0. Una sola vez
```bash
cd plataforma-accesos && pnpm install
cd ../microcurso && pnpm install
```

## 1. Preparar los datos de la demo
En `plataforma-accesos`:
```bash
pnpm run db:local          # levanta Postgres y crea las tablas (queda en segundo plano)
pnpm run demo:preparar     # crea administrador, vendedor, el producto, su llave y el cupo
```
`demo:preparar` imprime los usuarios y la **llave del producto** (se muestra una sola vez) y deja un archivo con las líneas para microcurso:
`plataforma-accesos/.data/demo-microcurso.env.txt`. Puedes ejecutarlo otra vez cuando quieras: no duplica nada (solo genera una llave nueva).

Usuarios de la demo: `demo-admin` / `Demo-admin-2026!` y `demo-vendedor` / `Demo-vendedor-2026!`.

## 2. Conectar microcurso (una vez)
Abre `.data/demo-microcurso.env.txt` y **pega esas 5 líneas al final de `microcurso/.env.local`**:
```
ACCESO_MODO=ambos
PLATAFORMA_VALIDADOR_URL=http://localhost:3001
PLATAFORMA_ISSUER=http://localhost:3001
PLATAFORMA_PRODUCTO_SLUG=microcurso-local
PLATAFORMA_API_KEY=pak_…   (la llave real viene en el archivo)
```
`ACCESO_MODO=ambos` significa: los enlaces de siempre de microcurso siguen funcionando, y los de la plataforma también. Para volver a como estaba: borra esas líneas.

## 3. Levantar los servicios (una terminal cada uno)
```bash
# terminal A (plataforma-accesos)
pnpm run dev:validador
# terminal B (plataforma-accesos)
pnpm run dev:gestion
# terminal C (plataforma-accesos)
pnpm run outbox:local
# terminal D (microcurso)
pnpm run dev
```
Comprobación rápida: `curl localhost:3001/salud` debe responder `{"ok":true}`.

## 4. El recorrido principal (lo que hace un cliente real)
1. **Emite el acceso (rol vendedor).** Abre http://localhost:3100, entra como `demo-vendedor`. En **Mis productos** pulsa **Emitir acceso** (te pide el nombre del cliente, opcional). Aparece un cuadro con el **enlace** y el **PIN**: se muestran **una sola vez**. Cópialos.
2. **Mira que quede "ACTIVANDO → ACTIVA".** En **Mis accesos** el estado pasa solo a `ACTIVA` en unos segundos (es el paso 4 de la tabla: el validador recibe el acceso y avisa a gestion).
3. **El cliente entra.** Abre el enlace (algo como `http://localhost:3001/a/…`) **en otra ventana o en incógnito**, escribe el PIN. El portal te manda a **microcurso**, que te pide tu nombre y correo la primera vez y luego te deja en el curso.
4. **Espera ~40 segundos y recarga el curso.** El token de la demo dura 60 s: microcurso lo **renueva solo, sin pedirte el PIN**. En la terminal del validador verás `POST /v1/renovar … 200`.

## 5. Experimentos para entender cada pieza
**A. Suspender un acceso (el corte).** En gestion (vendedor → Mis accesos) pulsa **Suspender** y escribe un motivo. Espera a que `outbox:local` lo entregue (≤ 3 s) y, pasados unos segundos, recarga `http://localhost:3000/curso`: microcurso te saca con **"Este acceso ya no está activo"**. *Por qué tarda:* el producto solo se entera cuando renueva el token (≤ 1 minuto en la demo; 15 minutos con el valor por defecto). Como administrador puedes **Reactivar** y volver a entrar con el mismo enlace y PIN.

**B. PIN equivocado.** En el portal escribe un PIN malo 3 veces: te bloquea 1 minuto (luego 2, 4… hasta 60). Aun con el PIN correcto no entra mientras dure. Solución: **Nuevo PIN** en gestion (limpia el bloqueo).

**C. gestion apagado.** Detén la terminal B (gestion). Abre de nuevo el enlace del cliente: **entra igual**. El validador y el producto no dependen del panel.

**D. Auditoría.** Como `demo-admin`: pestaña **Auditoría**. Verás quién dio qué permiso, quién emitió, quién suspendió y el sello **"cadena de hashes íntegra"**.

**E. Cupo.** Como admin → Asignaciones: **Cupo** (cambiar), **Reponer** (devolver cupos), **Retirar** (el vendedor ya no puede emitir, pero **los accesos ya emitidos siguen valiendo**).

**F. Registrar otro producto.** Como admin → **Productos → Registrar producto**. Al crearlo se muestra su **llave** (una vez). Esa llave es lo que hace que *solo* ese producto pueda validar con tu plataforma. **Nueva llave** revoca la anterior.

**G. Las pantallas del validador "a mano" (curl).** Con la llave del producto (`PRODUCTO_API_KEY` de `sdk/.env.local`) y un token (cópialo del formulario del portal o de las cookies; en la demo, el HTML del portal lleva `access_token`):
```bash
KEY=$(grep PRODUCTO_API_KEY sdk/.env.local | cut -d= -f2-)
curl -s localhost:3001/.well-known/jwks.json                       # clave pública (cualquiera puede verla)
curl -s -X POST localhost:3001/v1/validar -H "authorization: Bearer $KEY" \
     -H 'content-type: application/json' -d '{"token":"<el JWT>"}'   # ¿vale AHORA?
curl -s -X POST localhost:3001/v1/renovar -H "authorization: Bearer $KEY" \
     -H 'content-type: application/json' -d '{"token":"<el JWT>"}'   # token nuevo, sin PIN
```
Respuestas: `{"valido":true,…}`, `{"valido":false,"motivo":"suspendido"}`, `{"renovado":false,"motivo":"revocado"}`. Sin llave o con una de otro producto: `401`.

**H. Métricas.** `curl -s localhost:3001/metrics -H "authorization: Bearer $(grep METRICAS_TOKEN validador/.env.local | cut -d= -f2-)"` (intentos de PIN, latencias). Las de gestion (atraso de eventos, integridad de la auditoría): `/api/interno/metricas` con `Authorization: Bearer $CRON_SECRET` de `gestion/.env.local`.

**I. Probar el SDK sin microcurso.** `pnpm --filter @plataforma/sdk run ejemplo` levanta un producto mínimo en http://localhost:4000 protegido con 2 líneas del SDK. Para usarlo registra en gestion un producto nuevo con slug `ejemplo` y URL de entrada `http://localhost:4000/entrar`, y pon su llave y `PRODUCTO_SLUG=ejemplo` en `sdk/.env.local`.

**J. Migración (sin tocar nada).** Simula traer los accesos de siempre de microcurso:
```bash
pnpm run migrar importar --pglite ../microcurso/.data/pglite --producto microcurso-local --simular
```
Solo cuenta; no escribe. Mira `docs/RUNBOOK.md` §4 para hacerla de verdad.

## 6. Si algo no funciona
| Síntoma | Causa probable |
|---|---|
| El cliente queda en "ACTIVANDO" | `outbox:local` no está corriendo (terminal C) |
| El portal dice "PIN incorrecto" con el PIN bueno | El enlace es de otra ejecución; o te bloqueó (espera 1 min / **Nuevo PIN**) |
| microcurso responde 404 en `/acceso/callback` | `ACCESO_MODO` no está en `ambos`/`plataforma`, o no reiniciaste microcurso tras pegar las líneas |
| `PLATAFORMA_VALIDADOR_URL` error | Falta esa línea en `microcurso/.env.local` |
| Tras `demo:preparar` microcurso dice llave inválida | `demo:preparar` genera una llave nueva cada vez: vuelve a pegar la del archivo y reinicia microcurso |
| Puertos ocupados | 3000 microcurso, 3001 validador, 3100 gestion, 4000 ejemplo, 54330 base |

Detener todo: `Ctrl+C` en cada terminal y `pnpm run db:local:detener`. Empezar de cero la base de la demo: detén Postgres y borra la carpeta `plataforma-accesos/.data/pg` (solo datos de prueba), luego repite desde el paso 1.
