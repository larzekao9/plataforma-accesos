# Plataforma de Accesos — plan de arquitectura, backend e infraestructura

Fecha: 2026-11-15 · Estado: **Fases 1 a 7 hechas** (autorizadas por el propietario el 2026-11-15). Pendiente: despliegue real (Neon/Vercel), que no se ha probado
Reemplaza/amplía: `microcurso/docs/PLAN_PLATAFORMA_ACCESOS.md` (primer borrador).


## 0. Decisiones ya tomadas (2026-11-15)
1. Quitarle un producto a un vendedor **solo impide emitir nuevos accesos**. Los clientes que ya pagaron no se ven afectados.
2. Cada vendedor tiene un **cupo por producto** (límite de accesos que puede emitir), fijado por el administrador.
3. Un link por producto (propuesta mía, ver §6.1), con "paquetes" más adelante si hace falta.
4. Hosting: Vercel + Neon.
5. **Tres piezas separadas, cada una en su carpeta:** `gestion` (administrador y vendedor), `validador` (acceso del cliente y validación) y `microcurso` (solo el flujo de cursos).
6. **`microcurso` es de acceso de por vida** (sin vencimiento): su producto usa vigencia `vitalicia`. Otros productos podrán tener vigencia por días.
7. El administrador repone cupo **a mano**; puede suspender cualquier acceso. Esquemas separados (`gestion` y `validacion`) dentro del mismo Neon.
8. La conexión con `microcurso` se hace **cuando tú lo indiques**. Mientras tanto `microcurso` sigue funcionando como hoy.

## 1. Qué es y qué NO es
**Es:** un sistema aparte que decide quién puede entrar a qué producto digital, y deja registro de quién dio ese permiso.
**No es:** tienda ni cobro (la venta queda fuera), ni contenido de productos. `microcurso` pasa a ser **un producto más**, cliente de esta plataforma.

Tres actores:
| Actor | Puede |
|---|---|
| **Administrador** | Crear productos, crear vendedores, **asignar productos a vendedores** (con cupo y vigencia), revocar, ver todo el registro |
| **Vendedor** | Solo emitir/ver/suspender accesos de **los productos que el admin le asignó**, dentro de su cupo |
| **Cliente** | Entrar con link + PIN; no tiene cuenta |

## 2. Modelo de dominio
```
Producto 1──* Asignacion *──1 Vendedor        (admin da permiso: cupo, vigencia, estado)
Asignacion 1──* Concesion *──1 Producto       (vendedor emite el acceso al cliente)
Concesion 1──* Credencial                     (link+PIN hoy; otras formas después)
todo lo anterior ──► Auditoria (append-only, con cadena de hashes)
```
Tablas principales (todas con `id`, `creadoEn`, `actualizadoEn`):
- `productos`: slug, nombre, tipo (`curso|html|externo`), modo_validacion (`jwt|api|proxy`), origen (url), ttl_token, estado.
- `vendedores`: identidad de staff (scrypt, como `personal` hoy), estado.
- `asignaciones`: producto_id, vendedor_id, cupo_total, cupo_usado, vence, estado, otorgada_por, motivo. **Es el registro de "nosotros le damos el permiso"**; los cambios no se editan, se agregan filas de historial.
- `concesiones`: asignacion_id, producto_id (desnormalizado), titular (datos personales cifrados + índice ciego, como hoy), estado (máquina de estados tipada, la que ya existe), vence, emitida_por.
- `credenciales`: concesion_id, hash_token (único), hash_pin, intentos, bloqueo, version_sesion.
- `claves_firma`: kid, algoritmo, publica, privada_cifrada, estado (activa/retirando/retirada).
- `api_keys_producto`: producto_id, hash, ultimo_uso, estado.
- `auditoria`: actor, accion, objeto, antes/después, hash_prev, hash.
- `outbox`: eventos a entregar (revocación, vencimiento) con idempotency key.

Reglas que el dominio (código puro) debe garantizar:
1. Un vendedor solo emite sobre una asignación suya, vigente y con cupo.
2. Emitir consume cupo **de forma atómica** (una sola transacción con `UPDATE … WHERE cupo_usado < cupo_total`); dos emisiones simultáneas nunca pasan el cupo.
3. Quitar o suspender una asignación **no toca** las concesiones ya emitidas: solo impide emitir nuevas. Suspender o revocar una concesión concreta es una acción aparte (administrador, siempre auditada).
4. El cupo cuenta concesiones emitidas. Si una concesión se revoca, el cupo **no** se devuelve por defecto; el administrador puede reponerlo (ver §10).
5. Todo cambio de permiso deja fila en `auditoria`.

## 3. Arquitectura: tres piezas, tres carpetas
```
didacticoscurso/
├─ microcurso/                 SOLO flujo de cursos (lecciones, tarjetas, progreso, certificado)
└─ plataforma-accesos/
   ├─ gestion/      administrador + vendedor: panel y API (catálogo, asignaciones, emisión, auditoría)
   ├─ validador/    servicio pequeño y sin estado: portal link+PIN, firma de tokens, JWKS, /validar
   ├─ contratos/    esquemas Zod y tipos compartidos (paquete)
   ├─ sdk/          librería que usan los productos para verificar tokens
   └─ docs/
```
Cada pieza tiene su `package.json`, sus tests y su proyecto de Vercel. `gestion` y `validador` **no se importan entre sí**: solo comparten `contratos`. `microcurso` solo conocerá `sdk`.

**Dentro de cada pieza:** monolito modular con núcleo funcional (reglas puras) y cáscara imperativa, más tests guardianes de límites (lo mismo que ya aplicaste en `microcurso`).
- `gestion`: `catalogo` · `vendedores` · `asignaciones` · `concesiones` · `auditoria` · `publicador` (outbox).
- `validador`: `credenciales` · `portal-cliente` · `firma` (claves, JWKS) · `validacion` · `revocaciones` · `receptor` (recibe eventos de gestión).

### Quién es dueño de qué dato
Un solo proyecto Neon al inicio, con **dos esquemas y roles distintos**:
| Esquema | Dueño (lee y escribe) | El otro |
|---|---|---|
| `gestion`: productos, vendedores, asignaciones, concesiones, auditoría, outbox | `gestion` | `validador` sin acceso |
| `validacion`: credenciales (hashes), intentos de PIN, bloqueos, claves de firma, API keys de productos, revocaciones | `validador` | `gestion` sin acceso |

`gestion` **nunca escribe** en `validacion`. Le manda eventos firmados y el `validador` los aplica (idempotente). Así, si un día quieres bases de datos separadas, no hay que rediseñar nada; solo cambiar la cadena de conexión. Trade-off honesto: con una sola base en Neon, esa base sigue siendo un punto común de fallo; se mitiga con la alta disponibilidad de Neon y respaldos, y se resuelve del todo separando las bases cuando el tráfico lo justifique.

### Flujo de emisión (el vendedor crea un acceso)
1. `gestion`, en **una transacción**: verifica asignación vigente y cupo, consume cupo, crea la concesión, genera token y PIN, guarda en el outbox el evento `credencial.emitida` (solo **hashes**) y registra auditoría.
2. El vendedor ve el link y el PIN **una sola vez** (en gestión no quedan en claro).
3. El outbox entrega el evento al `validador` (HTTP firmado con HMAC, reintentos con backoff, idempotencia). El `validador` crea la credencial. Hasta ese momento la concesión aparece como "activando" (normalmente segundos).
4. Revocaciones y vencimientos viajan igual (`concesion.suspendida`).

### Flujo del cliente
Cliente abre el link del `validador` → PIN → el `validador` firma un token (`aud` = producto) → redirige al producto → el SDK lo verifica sin llamar a nadie.

### Qué pasa si algo se cae
| Cae | Efecto |
|---|---|
| `gestion` (panel/emisión) | Nadie puede emitir ni administrar; **los clientes siguen entrando** |
| `validador` | No se pueden iniciar sesiones nuevas con link+PIN ni renovar tokens; los tokens ya emitidos siguen valiendo hasta que venzan, y el SDK tiene un periodo de gracia configurable |
| `microcurso` | Solo afecta los cursos |

### Camino caliente
El tráfico alto (verificar y renovar) está solo en `validador`. Si crece, se escala esa pieza sin tocar `gestion`.

## 4. Patrones de diseño (qué y dónde)
| Patrón | Dónde | Por qué |
|---|---|---|
| Máquina de estados tipada | concesión y asignación | transiciones inválidas imposibles (ya la tienes) |
| Registry/Strategy | tipos de producto y modos de validación (`jwt`,`api`,`proxy`) | producto nuevo = entrada nueva, sin `if` dispersos |
| Puerto/adaptador (hexagonal) | `ValidadorAcceso` en `microcurso`: adaptador local (hoy) y remoto (nuevo) | migrar sin romper |
| Strangler Fig + anti-corruption layer | migración de microcurso | se traslada por tramos, el viejo sigue vivo hasta el final |
| Outbox + idempotencia | webhooks de revocación | no se pierden eventos ni se duplican efectos |
| Decorator/middleware (`manejar`) | autenticación, rate limit, errores unificados | una sola forma de manejar errores |
| Cache-aside | clave pública (JWKS), estado de concesión | aliviar BD en lectura |
| Circuit breaker + reintentos con backoff y jitter | SDK y webhooks | un fallo remoto no tumba al que llama |
| Bulkhead | pools de conexión separados para validación y gestión | un pico en una no ahoga la otra |
| Guardian tests (fitness functions) | límites de módulos, dominio sin I/O | la arquitectura no se degrada sola |
**No** usar: Repository genérico, CQRS con bus de eventos, microservicios, blockchain.

## 5. Permisos (quién puede qué)
RBAC mínimo (`administrador`, `vendedor`) **más** la restricción por `asignaciones` (el vendedor solo toca lo asignado). Eso cubre el caso sin motor de políticas. Motores tipo OpenFGA/Cerbos solo si aparecen jerarquías (vendedores con subvendedores, equipos).

## 6. Validación: cómo entra un cliente y cómo valida el producto
```
Vendedor ─emite→ Concesion + link  ─(WhatsApp, etc.)→ Cliente
Cliente abre  accesos.midominio/a/<token>  →  PIN  →  (OK)
Plataforma firma JWT {iss, aud=producto, sub=concesion(opaco), exp corto, jti, typ=at+jwt}
Redirección al producto con el token  →  SDK del producto verifica con la clave pública (offline)
→ el producto abre SU sesión local. A partir de ahí NO consulta a la plataforma en cada clic.
```
- Renovación: el producto pide token nuevo cada X minutos (o al vencer su sesión local); ahí se detecta la revocación. Para revocación inmediata, el producto activa el modo `api` (consulta cada vez) o recibe webhook.
- Modo `proxy` (forward-auth) para HTML estáticos sin código: la plataforma responde 2xx/401 a un portero.
- `sub` es un id **opaco** de concesión: el producto no recibe datos personales, solo lo que necesita.
- Producto → plataforma: API key por producto (solo se guarda su hash) o firma HMAC.


### 6.1 ¿Un link por cliente o por producto? Propuesta
**Un link y un PIN por producto (por concesión).** Razones prácticas:
- Cada producto lo puede vender un vendedor distinto, con fechas de vencimiento distintas; revocar uno no afecta al otro.
- Si un link se filtra, solo se expone un producto.
- El cupo y la auditoría se cuentan por concesión, sin ambigüedad.
- El link lleva directo al producto, sin pantallas intermedias.

Para versatilidad, dos extensiones **sin cambiar el modelo**: (a) **paquetes**: un vendedor emite un paquete y el sistema crea varias concesiones con un solo link de entrada; (b) **"Mi portal"** futuro: como `titular` tiene índice ciego (teléfono/correo), se pueden agrupar las concesiones de una persona sin que haya cuenta. Ambas se agregan después.

## 7. Criptografía (resumen)
- Token de link: 256 bits aleatorios, solo hash en BD. PIN: HMAC + secreto + bloqueo (existentes).
- JWT: firma asimétrica Ed25519/ES256, `kid` + JWKS público, rotación programada; privada fuera del código (secret manager/KMS), nunca en el repo.
- Verificación estricta en el SDK: `alg` fijo, `iss`, `aud`, `exp`, `typ=at+jwt` (evita que un token de otro tipo valga).
- Webhooks: HMAC con marca de tiempo y tolerancia (anti-repetición).
- Datos personales: cifrado en reposo + índice ciego (existente).
- Auditoría: cadena de hashes (cada fila incluye el hash de la anterior). Opcional futuro: publicar un hash resumen en sellado de tiempo público. Blockchain propia: no.

## 8. Resiliencia y carga ("que no se tumbe")
Objetivos a acordar (son metas, no datos medidos): validación p95 < 100 ms; disponibilidad de la validación mayor que la del panel.
1. **La mayoría de las peticiones no llegan a la plataforma:** verificación offline con JWT.
2. **Rate limiting** por IP, por credencial y por producto (extiende `limitesRitmo`); bloqueo progresivo del PIN.
3. **Idempotencia** en emisión y webhooks; **timeouts** en toda llamada externa.
4. **Caché con tolerancia a caída (stale-if-error):** si la plataforma no responde, el SDK sigue con el último estado conocido durante un periodo de gracia configurable por producto.
5. **Pools de BD separados** (validación vs. gestión); conexiones pooleadas (Neon pooler o equivalente).
6. **Degradación controlada:** emisión y panel pueden fallar sin afectar la validación.
7. **Observabilidad:** logs estructurados con id de petición, métricas (latencia, 401/403, tasa de bloqueos PIN, cola outbox), alertas.
8. **Respaldos y recuperación:** copias de BD probadas con una restauración real; claves de firma respaldadas por separado.
9. **Pruebas de carga** antes de abrir (k6 o similar) y prueba de caos simple: apagar el panel y ver que la validación sigue.

## 9. Fases (cada una termina con algo usable y probado)
`microcurso` **no se toca** hasta la fase 5, y esa fase la arrancas tú.
| Fase | Entregable | Criterio de "hecho" |
|---|---|---|
| **0 · Decisiones** | Responder las preguntas pendientes de §10; nombres y dominios | decisiones por escrito |
| **1 · Base** *(HECHA 2026-11-15: workspace, `contratos` Zod, Drizzle por esquema, concurrencia real, CI, guardianes; ver README)* | Carpeta `plataforma-accesos`, `contratos`, reglas puras (asignación, cupo, estados), dos esquemas y roles en Neon, CI, guardianes | tests de cupo, estados y **concurrencia** (100 emisiones simultáneas no pasan el cupo) |
| **2 · Gestión** *(HECHA 2026-11-15: casos de uso, emisión transaccional, auditoría con cadena, outbox, API y panel; ver §12)* | Productos, vendedores, asignaciones, emisión, suspensión, auditoría; panel de administrador y de vendedor | el administrador asigna con cupo; el vendedor emite solo dentro de su asignación; quitar la asignación no afecta accesos ya emitidos |
| **3 · Validador** *(HECHA 2026-11-15: receptor, portal link+PIN, firma Ed25519 + JWKS, /v1/validar; ver §12)* | Receptor de eventos, portal link+PIN, bloqueos, firma de tokens, JWKS, `/validar` | cliente entra con link+PIN; revocación llega al validador; `gestion` apagado y el cliente igual entra |
| **4 · SDK y producto de prueba** *(HECHA 2026-11-15; ver §12)* | `sdk` + un HTML de ejemplo protegido | el producto de prueba valida con pocas líneas; token de otro producto es rechazado |
| **5 · Conectar microcurso** *(HECHA 2026-11-15; ver §12)* | Puerto `ValidadorAcceso` en `microcurso` con adaptador remoto; el flujo viejo sigue funcionando en paralelo | un curso se abre con un acceso emitido por la plataforma nueva |
| **6 · Migración** *(HERRAMIENTA HECHA y probada; el corte en producción queda por hacer, ver docs/RUNBOOK.md)* | Mover accesos y vendedores existentes; retirar de `microcurso` lo que ya no le toca | cero accesos perdidos (conteo y muestreo) |
| **7 · Endurecimiento** *(HECHA en local, ver §12 y docs/RUNBOOK.md)* | Modo `api`/`proxy` si hace falta, métricas, alertas, pruebas de carga y de caída, runbook | pruebas de carga y de caos superadas |

## 10. Decisiones abiertas (las tachadas ya están decididas)
1. ~~Reposición de cupo~~ → decidido: manual por el administrador.
2. **Quién puede suspender una concesión concreta:** propuesta: el administrador siempre; el vendedor solo las suyas (por ejemplo, para regenerar un PIN). Todo queda en auditoría.
3. **Qué queda en `microcurso` para administrar:** el contenido de los cursos y las revisiones de certificados, con su propio acceso de personal limitado a eso. ¿De acuerdo?
4. **Nombres y dominios:** por ejemplo `acceso.tudominio.com` para el validador y `gestion.tudominio.com` para el panel.
5. ~~Base de datos~~ → decidido: un Neon, dos esquemas.
6. **Framework de `validador`:** propuesta: una API ligera (Hono) para que sea pequeña y rápida; `gestion` en Next.js. ¿De acuerdo?

## 11. Riesgos
- Complejidad prematura: por eso las fases entregan valor desde la 2 y no se separa la validación hasta que haga falta.
- La plataforma pasa a ser punto único de fallo: se mitiga con verificación offline, caché con gracia y alta disponibilidad de la BD.
- Fuga de la clave privada: compromete todos los productos; por eso KMS/secret manager, rotación y plan de emergencia (revocar `kid`).
- Migración de datos personales: cifrado y claves deben viajar bien; se valida por conteo y muestreo.
- Sin verificar aún: límites de planes (Neon/Vercel), costos, y comportamiento del `proxy` de Next 16 para reenvíos.
- Cola entre `gestion` y `validador`: si falla, hay retraso entre emitir y poder entrar. Se mitiga con reintentos, estado "activando" visible y alerta si la cola se atrasa.
- Dos proyectos de Vercel y funciones sin estado: hay que revisar arranques en frío y límite de conexiones a Neon (usar su pooler). Sin verificar.


## 12. Estado de implementación
### Fase 1 · Base — hecha (2026-11-15)
- Workspace npm: `contratos`, `gestion`, `validador`, `sdk` (este último vacío hasta la fase 4). Runner único: vitest.
- `contratos`: Zod de la API, de los 4 eventos del outbox (solo hashes), del JWT, del JWKS, y `ErrorApp` unificado.
- Capa de datos Drizzle por esquema (`gestion/src/datos`, `validador/src/datos`) con **cadena y pool propios** (`GESTION_DATABASE_URL`, `VALIDADOR_DATABASE_URL`), `prepare: false` para el pooler de Neon. Las migraciones SQL siguen siendo la referencia: una prueba falla si Drizzle se desvía de ellas.
- Emisión atómica (`consumirCupo` + `reservarEmision`) y prueba de concurrencia: 100 emisiones simultáneas sobre cupo 10 = exactamente 10 concesiones (PGlite y Postgres 16 real con `TEST_DATABASE_URL`). Una versión deliberadamente no atómica hace fallar la prueba.
- Guardianes: dominio puro en `gestion` y `validador`; `gestion` y `validador` no se importan; `contratos` solo depende de zod y módulos nativos de Node; cadenas de conexión independientes; sin secretos en el repo; `.env.example` sin valores. Prueba de aislamiento por roles.
- CI (`.github/workflows/ci.yml`): typecheck, lint, tests con Postgres real, verificación SQL, `pnpm audit` de producción.

### Decisiones de la fase 1 que se aplicaron en la fase 2 (aceptadas al continuar)
1. **Regenerar PIN** necesita un evento que no está en la lista de 4 (propuesta: `credencial.pin_regenerado` con el nuevo `hash_pin`).
2. **Confirmación ACTIVANDO → ACTIVA**: el validador no puede escribir en `gestion`. Propuesta: `gestion` expone un endpoint firmado con HMAC que el validador llama tras aplicar `credencial.emitida` (evento `concesion.activada`, validador→gestion).
3. **Vencimiento (VENCIDA)**: el estado existe en el dominio pero ningún evento lo propaga; el validador ya compara `vence` por su cuenta, así que no hace falta evento salvo para reflejarlo en el panel.

### Fase 2 · Gestión — hecha (2026-11-15)
**Qué hay** (`gestion/src`, capas de abajo hacia arriba y vigiladas por un guardián: `dominio ← datos ← auditoria ← casos-uso ← publicador/web ← app`):
- **Autenticación del personal**: scrypt (N=2^17, hash señuelo para no delatar usuarios), sesión JWT HS256 con jose en cookie `HttpOnly; SameSite=Strict`, bloqueo progresivo por usuario (5 fallos → 1, 2, 4… hasta 60 min), límite de ritmo por IP, comprobación de `Origin` contra CSRF. Cada petición revalida que la cuenta siga ACTIVA.
- **Casos de uso** (núcleo funcional = `dominio/`, cáscara imperativa = `casos-uso/`): crear producto/vendedor, asignar con cupo y vigencia, ajustar/reponer cupo, suspender/reactivar/retirar asignación, emitir, suspender/reactivar/revocar concesión, regenerar PIN, confirmar activación. Los administradores se crean solo por consola (`pnpm run admin:crear`).
- **Emitir = UNA transacción**: permisos con `puede()`, producto activo, idempotencia (`clave_idempotencia`), cupo atómico, concesión `ACTIVANDO`, token (256 bits) y PIN, evento `credencial.emitida` en el outbox con **solo hashes**, auditoría. El enlace y el PIN salen una sola vez en la respuesta.
- **Auditoría** con cadena de hashes (SHA-256 sobre JSON canónico), altas serializadas con `pg_advisory_xact_lock`, rechazo de campos con nombre de secreto y `verificarCadena` (visible en el panel).
- **Outbox**: worker con `FOR UPDATE SKIP LOCKED`, HMAC + marca de tiempo, `idempotency-key`, backoff exponencial con jitter, **orden garantizado por concesión**, nunca descarta eventos. Se dispara desde Vercel Cron (`/api/cron/outbox`, `CRON_SECRET`).
- **API** (`web/rutas.ts` + `manejar`): errores unificados `{error, mensaje?, id_peticion}`, logs JSON con id de petición y secretos ocultos, cabeceras de seguridad. Punto de entrada del validador: `POST /api/interno/activaciones` (HMAC + anti-repetición).
- **Panel Next.js 16** (`/login`, `/`): administrador (asignaciones, accesos, productos, vendedores, auditoría) y vendedor (solo sus productos y accesos).
- Migración nueva `0002_staff_e_idempotencia.sql`; evento nuevo `credencial.pin_regenerado`; el hash del PIN se calcula con un secreto compartido `PIN_HMAC_SECRETO` (ver abajo).

**Decisiones de diseño tomadas (revísalas):**
1. El hash del PIN es HMAC-SHA-256 con secreto de servidor, atado al id de la concesión. Como el hash viaja en el evento, **gestion y validador comparten `PIN_HMAC_SECRETO`**. Un PIN de 6 dígitos tiene solo 10^6 valores: sin ese secreto, un hash filtrado se rompería al instante.
2. Los eventos de una misma concesión salen en orden estricto; un evento atascado bloquea los siguientes de ESA concesión (no los de otras) hasta entregarse. Hay que vigilar el atraso (`intentos >= 12`).
3. El límite de ritmo por IP es persistente y atómico en PostgreSQL: todas las instancias de cada servicio comparten sus contadores. Si PostgreSQL no responde, el handler rechaza la petición con 503 (fail-closed).

**Verificado**: typecheck, lint, `next build`, 163 pruebas con Postgres 16 real (100 emisiones simultáneas sobre cupo 10 con la emisión COMPLETA: 10 concesiones, 10 eventos, 10 auditorías, cadena intacta; 3 workers del outbox en paralelo sin entregar duplicados), flujo en el navegador contra Postgres local con los usuarios `gestion_app`/`validador_app` (aislamiento por roles confirmado). **No verificado**: Neon real, Vercel Cron (el plan Hobby limita la frecuencia), carga, y la entrega real al validador (no existe hasta la fase 3).

### Fase 3 · Validador — hecha (2026-11-15)
**Qué hay** (`validador/src`, capas `dominio ← datos ← casos-uso ← web`, vigiladas por guardianes):
- **Receptor** `POST /v1/eventos`: verifica HMAC + marca de tiempo (anti-repetición, 5 min), valida el contrato Zod y que la clave de idempotencia de la cabecera sea la del evento, y aplica de forma **idempotente** (`eventos_aplicados` se escribe en la MISMA transacción que el efecto). Un evento que falla a medias no queda marcado. Efectos: crea credencial, suspende/reactiva/revoca (suspender y revocar suben `version_sesion`; REVOCADA es terminal), cambia el hash del PIN y limpia el bloqueo.
- **Confirmación de activación**: tras aplicar `credencial.emitida` el validador llama a gestion (HMAC); si gestion no responde, devuelve 503 y el **outbox de gestion reenvía** hasta confirmar. El cliente entra de todos modos.
- **Portal** `GET/POST /a/<token>`: PIN con HMAC + secreto (`hashPin`), bloqueo progresivo por credencial (3 libres, luego 1, 2, 4… hasta 60 min) con la fila bloqueada `FOR UPDATE` (intentos en paralelo no se saltan el bloqueo), límite de ritmo por IP, respuesta idéntica para enlace inexistente y PIN malo, el estado (suspendida/revocada/vencida) solo se revela tras acertar el PIN. El token se entrega al producto con **POST automático** (no va en la URL); `Referrer-Policy: no-referrer`; el log registra la ruta como `/a/:token`.
- **Firma**: Ed25519 con `kid`; la privada cifrada con AES-256-GCM (clave maestra del entorno, ligada al `kid`); JWKS en `/.well-known/jwks.json` (ACTIVA + RETIRANDO); rotación (`pnpm run claves:rotar`) con gracia de 24 h + margen. JWT: `iss`, `aud`=slug, `sub`=id opaco, `exp`=ttl del producto, `jti`, cabecera `typ: at+jwt`.
- **`POST /v1/validar`** con API key por producto (`pnpm run apikey:crear <slug>`; solo se guarda el hash). Un producto solo valida tokens de su propio `aud`. Aquí la suspensión/revocación se nota AL INSTANTE.
- Migración `0002_validador_fase3.sql`. Entrada para Vercel (`validador/api/index.ts`, Hono) y servidor Node (`src/servidor.ts`).

**Cambios al contrato que debes conocer:** `credencial.emitida` ahora lleva `producto_origen` (URL a la que el portal entrega el token) porque el validador no puede leer la base de gestion. Los eventos emitidos por la fase 2 sin ese campo se rechazan (400) y, por el orden estricto por concesión, bloquearían las siguientes de ESA concesión; no hay datos reales todavía, pero habría que migrarlos si los hubiera. También moví el logger y el contrato del limitador de ritmo a `contratos` para no duplicarlos; el almacenamiento es específico de cada esquema y usa PostgreSQL.

**Decisiones de diseño (revísalas):**
1. El portal usa `form_post` hacia `producto_origen` (el producto debe aceptar un POST con `access_token`). Alternativa: redirección con el token en el fragmento (`#`) si el producto es una página estática; el SDK de la fase 4 decidirá.
2. El token solo prueba "acceso vigente ahora"; el producto abre su sesión local y renueva. Sin `/v1/validar`, la suspensión se nota como máximo al vencer el token (ttl por defecto 900 s, entre 60 y 86 400 s).
3. Límite de ritmo por IP persistente en PostgreSQL, compartido por todas las instancias del validador; si el almacenamiento falla, se responde 503 (fail-closed).

**Verificado**: typecheck, lint, 230 pruebas con Postgres 16 real, incluida una prueba de integración que cablea el worker REAL de gestion con el validador REAL (dos bases separadas): emitir → entregar → activar → entrar con link+PIN → validar → suspender/reactivar/revocar → regenerar PIN → "gestion apagado" (el cliente entra) → reintento de la confirmación. Además, recorrido en vivo con los dos servidores contra Postgres local (curl): sin secretos en los logs. **No verificado**: PostgreSQL de producción, despliegue en Ubuntu detrás del proxy inverso, carga/latencia y pruebas de caída con varias instancias.

### Fase 4 · SDK y producto de prueba — hecha (2026-11-15)
**Nota de proceso:** otro agente (Nemotron) empezó esta fase en el mismo repositorio sin que estuviera aprobada. Aproveché su código base (`verificar`, `jwks`, `circuito`) y reescribí lo demás; sus pruebas fallaban y las reemplacé.

- **`sdk`**: `crearValidador({ validadorUrl, issuer, audience, apiKey? })` → `verificar`, `renovar`, `validarEnLinea`.
  - `verificar` (offline): `alg` fijo EdDSA (rechaza `none` y otras familias), `typ: at+jwt`, `iss`, `aud` (un token de otro producto se rechaza), `exp`, y `sub`/`jti` obligatorios.
  - JWKS en caché (5 min) con **una sola descarga** aunque lleguen muchas peticiones, **stale-if-error con gracia configurable** (1 h) y sin acceso a ciegas pasada la gracia; **re-descarga ante `kid` desconocido** (rotación de claves) con límite de frecuencia; **circuit breaker** (5 fallos → 30 s) y **timeout** en todas las llamadas, aunque `fetch` ignore la señal de aborto.
  - README con el **límite documentado**: una suspensión o revocación se nota, como máximo, al vencer el token o en la siguiente renovación.
- **Validador: `POST /v1/renovar`** (nuevo, no estaba en el plan): el producto pide un token nuevo con su API key sin que el cliente ponga el PIN otra vez; se niega si el token ya venció, es de otro producto o la credencial está suspendida/revocada. Sin esto la decisión 8 ("renueva el token de forma transparente") no era posible, porque el portal exige PIN.
- **Producto de prueba** (`sdk/ejemplo/`): servidor mínimo; la integración es `acceso.verificar(token)`; abre su propia sesión local (8 h), renueva el token cuando le queda 1/3 de vida y cierra la sesión si la renovación falla.

**Verificado**: 12 pruebas de integración (validador real + SDK real + producto de ejemplo, sin red) y 30 unitarias del SDK; entre otras: token de otro producto rechazado; token vencido rechazado; con gestion apagado el cliente entra igual; validador caído → sigue por gracia y luego deniega; rotación de claves sin reiniciar; sesión local más larga que el token; suspensión notada en la siguiente renovación; el SDK offline acepta un token revocado hasta que venza (documentado) mientras `validarEnLinea` y `renovar` lo rechazan. Recorrido **en vivo por HTTP** (gestion + validador + producto de prueba) contra Postgres local.
**No verificado**: Neon/Vercel, carga, ni un producto real en un navegador (el portal entrega con `POST` a `producto_origen`; en el desarrollo local ese origen es `https://microcurso.test`, así que el último salto lo hice a mano con curl).

### Fase 5 · Conectar microcurso — hecha (2026-11-15)
Cambios en `microcurso` (sin commit: están en su árbol de trabajo para que los revises):
- **Puerto `ValidadorAcceso`** (`src/lib/plataforma/validador.ts`) con adaptador remoto sobre el SDK; las reglas viven en `dominio/` (`modo-acceso.ts`, `renovacion-token.ts`).
- **`ACCESO_MODO`**: `local` (por defecto, nada cambia) · `ambos` (los enlaces de siempre siguen con su PIN local; los que este sitio no conoce van al portal) · `plataforma`.
- **Callback** `POST /acceso/callback` (fuera de `/api`: la llamada viene de otro origen): verifica el token con el SDK, crea el acceso local con `id` = id de la concesión (de ahí cuelgan progreso, intentos y constancia), abre la sesión local y guarda el token en una cookie `httpOnly`.
- **Renovación transparente** en `proxy.ts`: cuando al token le queda < 1/3 de vida pide uno nuevo (`/v1/renovar`, sin PIN); si la plataforma dice que ya no está vigente, cierra la sesión. Validador caído ⇒ se sigue con la sesión local.
- El SDK va **versionado dentro de microcurso** (`vendor/plataforma-sdk`, generado con `pnpm run sdk:exportar`) para que su CI y su despliegue no dependan de rutas fuera de su carpeta.
- **Registro unificado de producto**: al registrar un producto en gestion se genera su **API key** (se muestra una vez; al validador viaja solo el hash por el evento `producto.apikey_emitida`); "Nueva llave" revoca la anterior.
- `hashPin` ahora es idéntico al de microcurso (`HMAC(clave, id:pin)`).

### Fase 6 · Migración — herramienta hecha (2026-11-15)
`pnpm run migrar importar|verificar` (ver RUNBOOK §4): copia vendedores, administradores y accesos **sin que nadie cambie su enlace ni su PIN** (token = SHA-256 y PIN = HMAC con la misma fórmula; basta `PIN_HMAC_SECRETO` = `CLAVE_SERVIDOR` de microcurso, y `--comprobar-pin` aborta si no coincide). Idempotente, lee el origen en solo lectura (con PGlite trabaja sobre una copia), manda las credenciales por el outbox normal y `verificar` compara hash por hash. **No borra nada en microcurso**; retirar sus tablas viejas es un paso posterior y manual.

### Fase 7 · Endurecimiento — hecho en local (2026-11-15)
Métricas Prometheus en ambos servicios (atraso del outbox, ACTIVANDO atascadas, integridad de la auditoría, resultados de PIN, latencias), `--emergencia <kid>` para retirar una clave comprometida al instante, script de carga, prueba de respaldo/restauración y **docs/RUNBOOK.md**. Modos `api`/`proxy`: **no implementados a propósito** (productos propios).

**Verificación local integral (todo contra Postgres real):** emitir en gestion → portal → callback en microcurso → curso; renovación transparente (token de 60 s); suspender en gestion y ver cerrarse la sesión de microcurso; migración de los accesos reales de la base local de microcurso (6/6 hash por hash) y entrada de un estudiante migrado con su enlace y PIN **de siempre**; gestion apagado y el cliente entra igual; carga (validar p95 15,7 ms); respaldo y restauración con la cadena de auditoría íntegra.
**Descubrimientos:** (1) el estudiante de prueba de microcurso se había creado con la clave de juguete, no con la real de su `.env.local`: justo el error que `--comprobar-pin` evita; (2) un evento de la fase 2 sin `producto_origen` quedó atascado y hubo que repararlo con SQL (RUNBOOK 7.1).
**Sin verificar:** Neon, Vercel (incluido Cron en el plan Hobby), carga contra infraestructura real y el corte con los datos reales de producción.
