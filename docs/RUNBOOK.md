# Runbook — plataforma de accesos

Guía de operación. Lo marcado **(probado)** se ejecutó de verdad en local con Postgres real; lo marcado **(sin probar)** depende del entorno
real y debe comprobarse en el primer despliegue.

## 1. Piezas y variables
| Pieza | Proceso | Base (esquema / rol) | Variables clave |
|---|---|---|---|
| `gestion` | Next.js (panel + API) | `gestion` / `rol_gestion` | `GESTION_DATABASE_URL`, `GESTION_SESION_SECRETO`, `GESTION_CLAVE_DATOS`, `GESTION_CLAVE_INDICE`, `EVENTOS_HMAC_SECRETO`, `PIN_HMAC_SECRETO`, `VALIDADOR_URL`, `VALIDADOR_URL_PUBLICA` (opcional), `CRON_SECRET` |
| `validador` | Hono (portal, JWKS, `/v1/*`) | `validacion` / `rol_validador` | `VALIDADOR_DATABASE_URL`, `VALIDADOR_CLAVE_MAESTRA`, `VALIDADOR_ISSUER`, `PIN_HMAC_SECRETO`, `EVENTOS_HMAC_SECRETO`, `GESTION_URL`, `METRICAS_TOKEN` |
| producto (microcurso) | su propio sitio | la suya | `ACCESO_MODO`, `PLATAFORMA_VALIDADOR_URL`, `PLATAFORMA_ISSUER`, `PLATAFORMA_PRODUCTO_SLUG`, `PLATAFORMA_API_KEY` |

Reglas: `EVENTOS_HMAC_SECRETO` y `PIN_HMAC_SECRETO` tienen el **mismo valor** en gestion y validador. Cada servicio usa **su** cadena de conexión
(URL del *pooler* de Neon, usuario con `LOGIN` que hereda de `rol_gestion` o `rol_validador`). Nada de esto va al repositorio.

### URLs internas y públicas
En un servidor compartido, conservar `VALIDADOR_URL=http://127.0.0.1:3001` en gestion y su worker; el outbox solo usa esa URL.
Definir `VALIDADOR_URL_PUBLICA=https://acceso.ejemplo.com` para los nuevos enlaces del portal. Si se omite o queda vacía, se usa `VALIDADOR_URL` como antes.
La URL pública explícita debe ser un origen HTTPS sin credenciales, ruta (excepto barras finales), consulta ni fragmento.
En validador, `GESTION_URL=http://127.0.0.1:3100` mantiene las confirmaciones internas; `VALIDADOR_ISSUER=https://acceso.ejemplo.com` identifica los JWT, no la ruta de transporte.
Coordinar el cambio de issuer con los productos antes de emitir tokens: los tokens con el issuer anterior pueden dejar de validarse.
Los enlaces con PIN dentro del producto conservan su propia URL. Reiniciar gestion, outbox y validador según las variables modificadas.
No publicar `/v1/eventos`, `/api/interno/*`, `/api/cron/*` ni métricas en el proxy público.

## 2. Primer despliegue (sin probar)
1. PostgreSQL: ejecutar en orden, con el usuario propietario: `gestion/migraciones/0000_roles.sql`, `0001`, `0002`, `0003`, `0004`, `validador/migraciones/0001`, `0002`, `0003` y al final `9999_grants.sql`. Crear los usuarios `gestion_app` y `validador_app` (`CREATE ROLE … LOGIN PASSWORD '…' IN ROLE rol_gestion|rol_validador`).
2. Ubuntu: desplegar `gestion` y `validador` como procesos Node independientes detrás de un proxy inverso HTTPS (Nginx/Caddy), y el producto en su propio host. Todas las instancias de cada servicio deben apuntar al mismo PostgreSQL y esquema de ese servicio. Configurar el proxy para sobrescribir `X-Forwarded-For` y `X-Real-IP`; ver `docs/LIMITADOR_DISTRIBUIDO.md`.
3. Crear el primer administrador: `pnpm run admin:crear <usuario> "<Nombre>"` (con `GESTION_DATABASE_URL` de producción en `gestion/.env.local`).
4. Comprobar: `GET <validador>/salud`, `GET <validador>/.well-known/jwks.json`, login en el panel, y las métricas de la sección 6.

## 3. Registrar un producto
1. Panel → **Productos → Registrar producto**: slug (= `aud` de los tokens), nombre, tipo, **URL de entrada** (a donde el portal entrega el token con POST), vigencia y vida del token.
2. El panel muestra la **llave del producto UNA vez**. Ponla en el entorno del *servidor* del producto como `PLATAFORMA_API_KEY`. Gestion solo guarda y manda al validador su hash. **(probado)**
3. Perderla o filtrarla: **Nueva llave** (la anterior queda revocada en el validador cuando llega el evento).
4. Asignar el producto a un vendedor con cupo (pestaña Asignaciones).

### 3b. Dónde se pide el PIN
Al registrar el producto (panel → Productos) se elige **"En el portal de la plataforma"** (enlace al validador) o **"Dentro del producto"** (hay que dar la *URL base del enlace*, p. ej. `https://micurso.com/acceso`; los enlaces serán esa URL + el código). En el segundo caso el producto necesita `PLATAFORMA_API_KEY` y ejecutar `acceso.entrar(...)` desde su servidor (ver GUIA_COMPLETA §6.1b). En microcurso: `PLATAFORMA_PIN_EN=producto`. Cambiarlo solo afecta a los enlaces que se emitan después; los ya emitidos conservan su URL.

## 4. Conectar y migrar microcurso (fases 5 y 6)
`microcurso` tiene `ACCESO_MODO`: `local` (por defecto: nada cambia) → `ambos` → `plataforma`.
1. Registrar el producto (sección 3) y definir las variables `PLATAFORMA_*` en microcurso.
2. **`PIN_HMAC_SECRETO` debe ser la `CLAVE_SERVIDOR` de microcurso** (así los PIN guardados siguen valiendo). Si no coincide, nadie entra con su PIN de siempre.
3. Simular: `pnpm run migrar importar --origen <DATABASE_URL de microcurso> --simular`
4. Importar con la comprobación del secreto (usa un acceso cuyo PIN conozcas):
   `pnpm run migrar importar --origen <URL> --producto <slug> --comprobar-pin <idAcceso>:<pin>` — aborta sin escribir nada si el secreto no coincide. **(probado)**
5. Dejar correr el outbox (cron) hasta `gestion_outbox_pendientes 0` y ejecutar `pnpm run migrar verificar --origen <URL> --producto <slug>`: compara **hash por hash** origen ↔ gestion ↔ validador. Debe decir "Cero accesos perdidos". **(probado)**
6. Probar a mano con 2-3 accesos reales de la muestra que imprime `verificar` (enlace y PIN de siempre).
7. Poner `ACCESO_MODO=ambos`: los enlaces de siempre siguen con su PIN local; los nuevos van al portal. Pasado un tiempo, `plataforma`: todo enlace de microcurso redirige al portal. **(probado en local)**
8. **Marcha atrás en cualquier momento:** `ACCESO_MODO=local`. La migración no borra ni modifica nada en microcurso.
9. Retirar de microcurso sus tablas de accesos/PIN/vendedores **solo después** de operar un periodo en `plataforma` sin incidencias. Ese paso es destructivo y no está automatizado a propósito.
- **La duración la decide la plataforma, por producto** (vitalicia o N días, en el panel). Los accesos que entran por la plataforma **no llevan el plazo local de 30 días** de microcurso: se le quita al entrar (también a los migrados que lo traían) y no se les pone al confirmar sus datos. Los intentos y la constancia siguen siendo reglas de microcurso. Un acceso que YA estaba `EXPIRADO` en microcurso antes de migrar sigue expirado hasta que se le dé "extender" en el panel de microcurso.
- El cupo de cada vendedor se importa igual a lo ya emitido: el administrador lo amplía a mano. Los accesos sin vendedor cuelgan de un vendedor técnico `migracion` (suspendido).

## 5. Claves y secretos
| Qué | Rotación normal | Si se compromete |
|---|---|---|
| Clave de firma (Ed25519) | `pnpm run claves:rotar` (la vieja sigue 24 h+ en el JWKS para tokens ya emitidos) | `pnpm run claves:rotar --emergencia <kid>`: sale del JWKS **al instante**; los SDK la dejan de aceptar al refrescar el JWKS (≤ 5 min); los clientes vuelven a entrar con su PIN **(probado)** |
| `VALIDADOR_CLAVE_MAESTRA` (cifra las privadas) | Re-cifrar las filas de `claves_firma` con la nueva y rotar la clave de firma | Rotar la maestra + `--emergencia` sobre todas las claves |
| API key de un producto | Panel → Nueva llave | Igual: la anterior queda revocada |
| `EVENTOS_HMAC_SECRETO` | Cambiar en gestion y validador a la vez (una ventana corta de rechazos; el outbox reintenta) | Igual |
| `PIN_HMAC_SECRETO` | **No se puede rotar sin regenerar todos los PIN** (los hashes dependen de él) | Regenerar PIN de todas las concesiones |
| Sesión del panel / `CRON_SECRET` | Cambiar y desplegar (cierra sesiones) | Igual |

## 6. Métricas y alertas
- **gestion:** `GET /api/interno/metricas` con `Authorization: Bearer $CRON_SECRET`.
- **validador:** `GET /metrics` con `Authorization: Bearer $METRICAS_TOKEN` (sin token configurado no existe).
- Las etiquetas son rutas como patrón (`/a/:token`) y códigos; nunca tokens ni ids de personas.

| Métrica | Alerta | Qué significa / qué hacer |
|---|---|---|
| `gestion_outbox_edad_maxima_segundos` | > 300 | El validador no se entera de lo que pasa en gestion. Ver 7.1 |
| `gestion_outbox_atrasados` | > 0 | Eventos con ≥ 12 fallos. Ver 7.1 |
| `gestion_concesiones_activando_antiguas` | > 0 | Emitidas hace > 5 min sin confirmar. Ver 7.2 |
| `gestion_auditoria_integra` | = 0 | La cadena de hashes se rompió: incidente de seguridad. Restaurar desde el respaldo y comparar |
| `validador_pin_resultados_total{resultado="bloqueado"}` | pico | Fuerza bruta o un cliente con el PIN equivocado |
| `validador_peticiones_total{estado=~"5.."}` | > 1 % | Fallo del validador o de su base |
| `validador_peticion_segundos` p95 | > 100 ms | Objetivo del plan: validación p95 < 100 ms |

## 7. Qué hacer si…
1. **Outbox atrasado.** Mirar `ultimo_error` en `gestion.outbox` (`red`, `http_503`…). Validador caído ⇒ levantarlo; el outbox reintenta solo (backoff con jitter). Un evento atascado bloquea **solo** los de su misma concesión. Evento inválido (`http_400`): corregir su `carga` o, si es legado, completar el campo que falte (`jsonb_set`) y poner `proximo_intento = now()`. **(probado con un evento de la fase 2 sin `producto_origen`)**
2. **Concesión en ACTIVANDO.** El cliente ya puede entrar (el validador la tiene); solo falta que gestion lo sepa. Casi siempre es el outbox (7.1) o que `GESTION_URL` del validador no apunta bien.
3. **Gestion caído.** Nadie emite ni administra; **los clientes siguen entrando** y los productos siguen validando. **(probado en vivo)**
4. **Validador caído.** No hay entradas nuevas ni renovaciones; los productos siguen hasta que su token vence y el SDK tiene la gracia de su JWKS en caché (1 h por defecto). Pasada la gracia, deniega (nunca deja pasar a ciegas).
5. **Un cliente dice "PIN incorrecto".** Bloqueo progresivo (3 intentos libres, luego 1, 2, 4… hasta 60 min). Solución: **Nuevo PIN** desde el panel (limpia el bloqueo).
6. **Cortar un acceso ya.** Suspender/revocar en el panel; si el producto solo verifica offline se nota como máximo al vencer el token o en la siguiente renovación (`ttl` por producto: 60–86 400 s). Para cortar al instante el producto usa `validarEnLinea`.

## 8. Respaldo y restauración **(probado)**
```bash
pg_dump -Fc -f respaldo.dump "$DATABASE_URL_ADMIN"              # base completa (ambos esquemas)
createdb plataforma_restauracion && pg_restore --no-owner -d plataforma_restauracion respaldo.dump
```
Comprobado en local: conteos idénticos en concesiones, auditoría, outbox, productos, credenciales, claves y API keys, y `verificarCadena` sobre la base restaurada ⇒ `{"ok":true}`.
Respaldar **por separado**: `VALIDADOR_CLAVE_MAESTRA` (sin ella las claves privadas de la base no se pueden descifrar), `GESTION_CLAVE_DATOS` (datos del titular) y `PIN_HMAC_SECRETO`. En Neon, además, ramas/*point-in-time restore* (sin probar).

## 9. Pruebas de carga y de caída
- Carga: `pnpm run carga --url <validador> --api-key … --jwt … --enlace … --pin …`. Resultado **local** (un solo proceso Node, Postgres local, 20 clientes simultáneos, IPs distintas, 0 errores):

| Escenario | req/s | p50 | p95 | p99 |
|---|---|---|---|---|
| `GET /.well-known/jwks.json` | 3 423 | 5,7 ms | 7,5 ms | 10,0 ms |
| `POST /v1/validar` | 1 579 | 12,3 ms | 15,7 ms | 20,4 ms |
| `POST /v1/renovar` | 1 197 | 16,0 ms | 20,2 ms | 25,8 ms |
| `POST /a/<token>` (link + PIN) | 1 056 | 19,3 ms | 25,4 ms | 31,9 ms |

  Objetivo del plan (validación p95 < 100 ms): **cumplido en local**. Estos números **no** son de producción: falta repetirlos contra Vercel + Neon (latencia de red, arranques en frío, límite de conexiones del pooler).
- Caída: apagar gestion y comprobar que un cliente entra con su enlace y PIN **(probado en vivo con el navegador)**; también automatizado en `pruebas/e2e-gestion-validador.test.ts` y `pruebas/producto-sdk.test.ts`.

## 10. Decisiones que quedan registradas
- **Modos `api` y `proxy`** del plan (§6) **no se implementan**: todos los productos son propios y basta el modo `jwt` con el SDK. Si un día se vende un producto de terceros que no controlas, habrá que adelantar `proxy` (portero delante del producto) o entregar el contenido desde nuestro lado, porque un producto ajeno puede quitar la verificación de su código.
- El portal entrega el token con **POST** (`form_post`) a la URL de entrada del producto; no va en la URL ni en el historial.
- El límite de peticiones por IP es **en memoria** (por instancia); no sustituye al bloqueo por credencial (base de datos) ni al Firewall de Vercel.


## Operación en Ubuntu con systemd

Los secretos de producción se mantienen en archivos root:root 0600 fuera del repositorio, por ejemplo
`/etc/plataforma-accesos/gestion.env` y `/etc/plataforma-accesos/validador.env`.
Con NODE_ENV=production las herramientas de administrador y outbox usan exclusivamente las variables
inyectadas; en desarrollo pueden cargar gestion/.env.local si existe.

Alta del administrador: ejecutar el script como el usuario de gestión, con el entorno de Gestión
inyectado por systemd y una contraseña proporcionada por stdin mediante una entrada sin eco.
Por ejemplo, desde bash, con el repositorio instalado en /srv/plataforma-accesos/app:

```bash
sudo -v
read -r -s -p 'Contraseña del administrador: ' clave; echo
printf '%s\n' "$clave" | sudo systemd-run --wait --pipe --collect \
  --property=User=gestion --property=Group=gestion \
  --property=SupplementaryGroups=plataforma \
  --property=WorkingDirectory=/srv/plataforma-accesos/app \
  --property=EnvironmentFile=/etc/plataforma-accesos/gestion.env \
  --setenv=NODE_ENV=production \
  /usr/bin/node --import tsx scripts/crear-administrador.ts admin Administrador --clave-stdin
unset clave
```

No utilizar contraseñas en argumentos, historial ni logs. En producción no se genera ni imprime
automáticamente una contraseña. El modo ADMIN_CLAVE sigue admitido para automatización controlada.

Outbox: un único trabajador inicialmente, ejecutado como gestion desde la raíz del repositorio.
Usar EnvironmentFile de Gestión y Environment=OUTBOX_DB_POOL_MAX=2 en su unidad systemd.
Ejecutar `/usr/bin/node --import tsx scripts/outbox-local.ts`, con Restart=on-failure,
KillMode=mixed (SIGTERM al proceso principal antes de finalizar el grupo) y TimeoutStopSec=30.
SIGINT y SIGTERM detienen nuevas pasadas, interrumpen la espera y cierran el pool al terminar
la pasada en curso. En producción se reserva un evento por pasada para reducir el riesgo de
superar la reserva de 60 segundos; el intervalo sigue siendo de 3 segundos.
Esto limita el rendimiento inicial: medir retraso del outbox antes de incrementar capacidad.
No activar simultáneamente el cron HTTP y el trabajador sin revisar la concurrencia.
Un cierre forzado puede dejar una reserva temporal; el evento se reintentará según el mecanismo
existente. La entrega sigue siendo idempotente, no exactamente una vez.
