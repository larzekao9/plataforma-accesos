# Guía completa: cómo funciona la plataforma de accesos y cómo se conecta con tus productos digitales

Este documento explica **todo el sistema de principio a fin**: qué problema resuelve, quién hace qué, cómo viaja un acceso desde que
un vendedor lo crea hasta que el cliente entra, cómo se corta, y **cómo conectar un producto digital** (con código de ejemplo).

> Estado: fases 1 a 7 hechas y probadas **en local**. El despliegue real (Neon/Vercel) todavía no se ha hecho. Documentos hermanos:
> [PRUEBA_LOCAL.md](PRUEBA_LOCAL.md) (para verlo funcionar), [RUNBOOK.md](RUNBOOK.md) (operación y emergencias),
> [PLAN_ARQUITECTURA.md](PLAN_ARQUITECTURA.md) (decisiones y estado por fase).

---

## 1. Qué es y qué no es

**Es** un sistema aparte que decide **quién puede entrar a qué producto digital** y deja registro de **quién dio ese permiso**.
Tú vendes o regalas accesos; los clientes entran con **un enlace y un PIN** (sin cuenta, sin contraseña); los productos
(`microcurso`, un HTML protegido, otro curso…) **confían en nuestras firmas** para saber si alguien tiene acceso vigente.

**No es** una tienda ni un cobro (la venta queda fuera), ni guarda el contenido de los productos.

### Los tres actores
| Actor | Qué hace | Cómo entra |
|---|---|---|
| **Administrador** | Registra productos, crea vendedores, les asigna productos **con cupo**, suspende o revoca cualquier acceso, ve toda la auditoría | Usuario y contraseña en el panel |
| **Vendedor** | Emite accesos **solo de los productos que el administrador le asignó** y dentro de su cupo; suspende o regenera el PIN **solo de los que él emitió** | Usuario y contraseña en el panel |
| **Cliente** | Entra a un producto con **enlace + PIN**; no tiene cuenta | El enlace que le entregó el vendedor |

---

## 2. Las piezas

```mermaid
flowchart LR
  V[Vendedor / Administrador] -->|panel + API| G[gestion<br/>Next.js]
  G -->|eventos firmados<br/>outbox + HMAC| VAL[validador<br/>Hono]
  VAL -->|confirma activación<br/>HMAC| G
  C[Cliente<br/>enlace + PIN] --> VAL
  VAL -->|POST access_token| P[Producto digital<br/>con el SDK]
  P -->|renovar / validar<br/>API key| VAL
  P -.->|clave pública JWKS| VAL
  G --- DB[(Postgres<br/>esquema gestion)]
  VAL --- DB2[(Postgres<br/>esquema validacion)]
```

| Pieza | Para qué | Dónde vive |
|---|---|---|
| **`gestion`** | Panel y API de administrador y vendedor: productos, asignaciones con cupo, emisión, suspensión, auditoría | `gestion/` · esquema `gestion` |
| **`validador`** | Lo que ve el cliente: portal enlace + PIN, firma de tokens, clave pública (JWKS), validar y renovar | `validador/` · esquema `validacion` |
| **`contratos`** | Esquemas Zod compartidos: API, eventos, errores, funciones de hash y firma. Es lo **único** que comparten las dos piezas | `contratos/` |
| **`sdk`** | Librería que instala **cada producto** para verificar tokens | `sdk/` (se copia compilado al producto) |
| **Producto** | `microcurso` u otro: confía en el token y abre su propia sesión | tu repositorio del producto |

**Reglas de aislamiento (vigiladas por pruebas):**
- `gestion` y `validador` **no se importan entre sí**; solo comparten `contratos`.
- `gestion` **nunca escribe** en la base del validador: le manda **eventos firmados**. El validador los aplica de forma idempotente.
- Dos esquemas y dos roles de Postgres (`rol_gestion`, `rol_validador`) que **no pueden leerse entre sí**. Cada servicio tiene su propia cadena de conexión: separar las bases algún día es cambiar una variable.
- **Si `gestion` se apaga, los clientes siguen entrando.** Si el `validador` se apaga, los productos siguen un rato por la caché (ver §10).

---

## 3. Conceptos del modelo

```
Producto 1──* Asignación *──1 Vendedor      (el administrador da el permiso: cupo, vigencia, estado)
Asignación 1──* Concesión                    (el vendedor emite el acceso de UN cliente a UN producto)
Concesión 1── Credencial (en el validador)   (enlace + PIN, solo como hashes)
todo ──► Auditoría (solo se agrega, con cadena de hashes)
```

- **Producto**: lo que se protege. Tiene `slug` único (su identidad; será el `aud` de los tokens), nombre, tipo, **URL de entrada**
  (adonde el portal entrega el token), vigencia (**vitalicia** o por N días) y la **vida del token** (60 a 86 400 s; por defecto 900).
- **Asignación**: el permiso que el administrador le da a un vendedor sobre un producto, con **cupo**. Estados: `ACTIVA`, `SUSPENDIDA`, `RETIRADA`.
- **Concesión**: el acceso de un cliente a un producto. Estados: `ACTIVANDO` → `ACTIVA` → `SUSPENDIDA` / `VENCIDA` / `REVOCADA` (esta última es terminal).
- **Credencial**: la copia que guarda el validador: hash del enlace, hash del PIN, estado, vencimiento. **Nunca** el enlace ni el PIN en claro.

### Reglas de negocio (decididas y probadas)
1. **Quitar o suspender una asignación solo impide emitir nuevos accesos.** Los ya emitidos no se tocan.
2. **El cupo se consume de forma atómica** (una sola sentencia `UPDATE … WHERE cupo_usado < cupo_total`): 100 emisiones simultáneas sobre un cupo de 10 producen exactamente 10. Si una concesión se revoca, **el cupo no se devuelve**; el administrador lo repone a mano.
3. **Un enlace y un PIN por concesión** (por producto). Si un enlace se filtra, solo se expone un producto.
4. **Administrador**: puede suspender/reactivar/revocar cualquier acceso. **Vendedor**: solo suspende o regenera el PIN de los suyos; no reactiva ni revoca.
5. **Vigencia por producto: la decides tú.** Al registrar el producto eliges **vitalicia** (no vence) o **por N días**. La plataforma la aplica: pasada la fecha, el portal, `POST /v1/entrar` y la renovación responden "vencido" y el producto cierra la sesión en su siguiente renovación. Los productos que verifican los tokens (como `microcurso`) **no deben imponer un plazo propio encima**: en `microcurso` los accesos de la plataforma ya no llevan su antiguo plazo local de 30 días. (Hoy la vigencia es por producto, no por acceso individual.)
6. **Todo cambio de permiso queda en la auditoría**, con quién lo hizo.

---

## 4. El recorrido completo de un acceso

```mermaid
sequenceDiagram
  participant Ve as Vendedor
  participant G as gestion
  participant O as outbox
  participant Va as validador
  participant Cl as Cliente
  participant Pr as Producto
  Ve->>G: Emitir acceso (producto, nombre opcional)
  Note over G: UNA transacción: valida permisos y asignación,<br/>consume cupo, crea la concesión ACTIVANDO,<br/>genera token (256 bits) y PIN (6 dígitos),<br/>escribe en el outbox SOLO los hashes, audita
  G-->>Ve: enlace + PIN (se muestran UNA vez)
  O->>Va: credencial.emitida (HMAC + marca de tiempo + idempotencia)
  Va->>Va: crea la credencial (idempotente)
  Va->>G: confirma activación (HMAC) → concesión ACTIVA
  Ve->>Cl: entrega enlace y PIN (WhatsApp, etc.)
  Cl->>Va: abre el enlace, escribe el PIN
  Va->>Va: verifica PIN (bloqueo progresivo) y estado
  Va->>Pr: POST /entrar con access_token (JWT firmado)
  Pr->>Pr: verifica con el SDK (offline) y abre SU sesión
  loop mientras el cliente usa el producto
    Pr->>Va: renovar token (API key) cuando le queda < 1/3
    Va-->>Pr: token nuevo (o "ya no vale")
  end
```

### Paso a paso
1. **Emitir (gestion).** El vendedor elige una de sus asignaciones. En **una sola transacción de base de datos**:
   verifica sus permisos y que la asignación esté activa y vigente → consume cupo → crea la concesión en `ACTIVANDO` → genera el **token del enlace**
   (32 bytes aleatorios, 43 caracteres) y el **PIN** (6 dígitos) → guarda en el *outbox* el evento con **solo los hashes** → escribe la auditoría.
   Si algo falla, no queda nada (ni cupo consumido). El enlace y el PIN en claro se muestran **una sola vez**: ni gestion ni el validador los guardan.
2. **Entrega al validador (outbox).** Un worker envía el evento por HTTP **firmado con HMAC** y marca de tiempo, con una clave de idempotencia.
   Reintenta con espera exponencial y azar si falla, y **respeta el orden de los eventos de una misma concesión**. Nunca descarta un evento.
3. **Activación.** El validador crea la credencial y **avisa a gestion** (otra llamada firmada) para que la concesión pase de `ACTIVANDO` a `ACTIVA`.
   Mientras tanto el cliente **ya puede entrar**. Si el aviso falla, el validador pide a gestion que reenvíe el evento hasta lograrlo.
4. **El cliente entra.** Abre `https://acceso.tudominio.com/a/<token>`, escribe el PIN. El portal:
   - responde **igual** a un enlace inexistente que a un PIN incorrecto (no se puede averiguar qué enlaces existen);
   - bloquea de forma **progresiva** tras fallos: 3 intentos libres, luego 1, 2, 4… hasta 60 minutos (aun con el PIN bueno mientras dure);
   - solo revela si el acceso está suspendido, revocado o vencido **a quien ya acertó el PIN**.
5. **Entrega del token al producto.** Con el PIN correcto, el validador firma un **JWT de vida corta** y lo entrega al producto con un **POST automático**
   a su URL de entrada (campo `access_token`). El token **no va en la URL**, así no queda en historiales ni en registros.
6. **El producto abre su sesión.** Verifica el token con el SDK y abre **su propia sesión local** (que puede durar mucho más que el token).
7. **Renovación transparente.** Cuando al token le queda menos de un tercio de vida, el producto pide uno nuevo con su **API key**, sin molestar al cliente.
   Ahí se detecta una suspensión o revocación.

### Cómo se corta un acceso
El administrador (o el vendedor, en los suyos) pulsa **Suspender** o **Revocar**. Gestion lo guarda y manda el evento; el validador sube la
`version_sesion` y **deja de emitir tokens nuevos** para esa credencial.

> **Límite que debes conocer.** El token solo prueba *"esta persona tiene acceso vigente ahora"* y es de vida corta. Un producto que verifica
> **offline** se entera de la suspensión **como máximo cuando el token vence o en la siguiente renovación** (lo que ocurra primero). Con el valor por
> defecto son hasta 15 minutos; baja la vida del token del producto (mínimo 60 s) si necesitas cortar antes, o usa `validarEnLinea` en las acciones sensibles
> (consulta el estado actual: lo nota **al instante**).

---

## 5. El token de acceso (JWT)

```
Cabecera:  { "alg": "EdDSA", "typ": "at+jwt", "kid": "k-…" }
Reclamos:  { "iss": "<emisor del validador>",
             "aud": "<slug del producto>",
             "sub": "<id opaco de la concesión>",
             "iat": …, "exp": …,            // vida = ttl del producto (60–86 400 s)
             "jti": "<id único>" }
```
- **Firma Ed25519.** La clave **privada** está en la base **cifrada** (AES-256-GCM) con una clave maestra que vive en el entorno, nunca en la base ni en el repositorio.
  La **pública** se publica en `GET /.well-known/jwks.json` (con `kid`; soporta rotación).
- **`aud` = slug del producto**: un token del producto A **no sirve** en el B.
- **`sub` es opaco**: el producto no recibe nombre, correo ni teléfono; solo el id de la concesión.
- **`typ: at+jwt`**: evita que otro tipo de token se acepte por error.
- El SDK rechaza `alg: none`, otro algoritmo, `typ` distinto, `iss`/`aud` equivocados, vencidos, sin `sub`/`jti`, firma de otra clave o alterados.

---

## 6. Cómo conectar un producto digital

### 6.1 Registrar el producto (administrador)
1. Panel → **Productos → Registrar producto**: `slug` (ej. `mi-curso`), nombre, tipo, **URL de entrada** (ej. `https://micurso.com/acceso/callback`),
   vigencia y vida del token.
2. El panel muestra la **llave del producto** (`pak_…`) **una sola vez**. Guárdala en el entorno del **servidor** del producto como `PLATAFORMA_API_KEY`.
   - Gestion solo guarda su hash y manda al validador **solo el hash**. Perderla no es grave: **Nueva llave** (la anterior queda revocada).
3. Asigna el producto a un vendedor con cupo (pestaña **Asignaciones**).

### 6.1b ¿Dónde se pide el PIN? (por producto)
Al registrar el producto eliges una de dos formas; **la verificación es siempre del validador** (el PIN, el bloqueo progresivo y el estado no se duplican en cada producto):

| Opción | Qué ve el cliente | Cómo funciona |
|---|---|---|
| **En el portal de la plataforma** (por defecto) | El enlace apunta al validador: escribe el PIN en la pantalla de la plataforma y luego llega al producto | El portal entrega el token con un POST al producto (§4) |
| **Dentro del producto** | El enlace apunta al propio producto (`url_enlace` + código): escribe el PIN **en la pantalla del producto** y nunca ve la plataforma | El servidor del producto llama a `POST /v1/entrar` con su API key y el SDK (`acceso.entrar({ enlace, pin, ip })`); si el PIN es correcto recibe el token y abre su sesión |

`POST /v1/entrar` (API key del producto): `{ "enlace": "<43 caracteres>", "pin": "123456", "ip": "<IP real del cliente>" }` →
`{ "ok": true, "token": "…", "exp": … }` o `{ "ok": false, "error": "credenciales" | "bloqueado" | "suspendido" | "revocado" | "vencido", "minutos"?: n }`.
- Un enlace falso y un PIN malo responden **igual** (`credenciales`); suspendido/revocado/vencido solo se revelan tras acertar el PIN.
- **Un producto solo puede canjear enlaces de SU producto**: con el enlace de otro responde `credenciales` y no le suma fallos.
- El **bloqueo es el mismo** que el del portal (3 intentos libres, luego 1, 2, 4… hasta 60 min): fallar por un camino bloquea por el otro.
- El producto debe pasar la **IP real** del cliente (`ip`) para el límite por IP; si no, el límite se aplicaría a la IP del servidor del producto.
- En `microcurso`: `PLATAFORMA_PIN_EN=producto` (por defecto `portal`). Reutiliza su pantalla de PIN de siempre.

### 6.2 Qué debe hacer el producto (el contrato de integración)
El producto necesita **tres cosas**:

1. **Un endpoint que reciba el POST del portal** (la *URL de entrada*) con el campo de formulario `access_token`.
2. **Verificar el token** con el SDK y **abrir su propia sesión** (cookie `httpOnly`).
3. **Renovar** el token cuando le quede poca vida, y cerrar la sesión si la renovación dice que ya no vale.

Variables de entorno del producto:
| Variable | Qué es |
|---|---|
| `PLATAFORMA_VALIDADOR_URL` | URL del validador, ej. `https://acceso.tudominio.com` |
| `PLATAFORMA_ISSUER` | El emisor de los tokens (`VALIDADOR_ISSUER`); por defecto, la misma URL |
| `PLATAFORMA_PRODUCTO_SLUG` | El `slug` del producto: solo se aceptan tokens con ese `aud` |
| `PLATAFORMA_API_KEY` | La llave del producto. **Solo servidor. Nunca en el navegador ni en el repositorio** |

### 6.3 Instalar el SDK
El SDK es autónomo (solo depende de `jose`). Se copia **compilado** dentro del proyecto del producto para que su CI y su despliegue funcionen sin registros de paquetes:
```bash
# en plataforma-accesos
npm run sdk:exportar -- ../mi-producto/vendor/plataforma-sdk
# en mi-producto/package.json:  "@plataforma/sdk": "file:vendor/plataforma-sdk"   →   npm install
```

### 6.4 Ejemplo mínimo (cualquier servidor con `Request`/`Response`)
Es el producto de prueba incluido (`sdk/ejemplo/producto-prueba.ts`). La integración real son **dos líneas**:
```ts
import { crearValidador } from "@plataforma/sdk";

const acceso = crearValidador({
  validadorUrl: process.env.PLATAFORMA_VALIDADOR_URL!,
  issuer: process.env.PLATAFORMA_ISSUER!,
  audience: process.env.PLATAFORMA_PRODUCTO_SLUG!,     // el slug de TU producto
  apiKey: process.env.PLATAFORMA_API_KEY,               // para renovar y validar en línea
});

// POST /entrar  ← el portal entrega aquí el token
export async function entrar(req: Request): Promise<Response> {
  const token = String((await req.formData()).get("access_token") ?? "");
  const r = await acceso.verificar(token);                       // ← LÍNEA 1: ¿es válido y es para este producto?
  if (!r.valido) return new Response("Acceso denegado", { status: 401 });

  const sesion = crearSesionLocal({ sub: r.sub, token, exp: r.exp });   // tu sesión (cookie httpOnly)
  return new Response(null, { status: 303, headers: { location: "/", "set-cookie": sesion.cookie } });
}

// Antes de servir una página protegida: renovar si hace falta
export async function protegido(req: Request): Promise<Response> {
  const s = leerSesionLocal(req);
  if (!s) return new Response("Necesitas entrar", { status: 401 });
  if (s.restanteSegundos < s.vidaTotalSegundos / 3) {
    const n = await acceso.renovar(s.token);                     // ← LÍNEA 2: token nuevo, sin PIN
    if (n.renovado) s.actualizar(n.token, n.exp);
    else if (n.motivo !== "validador_no_disponible") return cerrarSesion(s);   // suspendido, revocado, vencido…
    // validador caído: se sigue con la sesión local (degradación controlada)
  }
  return new Response("Contenido protegido");
}
```

### 6.5 Ejemplo en Next.js (así está hecho en `microcurso`)
- **Callback** `src/app/acceso/callback/route.ts`: recibe el POST, llama a `procesarTokenPlataforma` (verifica con el SDK, crea el acceso local con `id` = `sub`, sube la versión de sesión), abre la cookie de sesión local y guarda el token en una cookie `httpOnly`. Está **fuera de `/api`** a propósito: la llamada viene de otro origen.
- **Renovación** en `src/proxy.ts`: antes de servir `/curso/*`, `/examen/*` y `/api/*`, si al token le queda menos de 1/3 de vida llama a `renovar`; si dice que no, borra las cookies y manda a `/acceso?m=revocado`.
- **Modo de acceso** `ACCESO_MODO`: `local` (por defecto; nada cambia) · `ambos` (los enlaces de siempre siguen con su PIN local; los nuevos van al portal) · `plataforma` (todo por la plataforma).

### 6.6 Qué hacer con cada motivo de rechazo
`verificar` (offline) devuelve `{ valido: true, sub, exp, … }` o `{ valido: false, motivo }`:

| Motivo | Significa | Qué hacer |
|---|---|---|
| `token_vencido` | Pasó su vida | Pedir que vuelva a abrir su enlace |
| `aud_invalido` | Token de **otro producto** | Rechazar |
| `iss_invalido`, `typ_invalido`, `alg_invalido`, `firma_invalida`, `clave_no_encontrada` | Token falso, alterado o de otro emisor | Rechazar |
| `validador_no_disponible` | No hay claves en caché y el validador no responde | Rechazar (**nunca** se entra a ciegas) |

`renovar` y `validarEnLinea` agregan `suspendido`, `revocado`, `invalido` y `api_key_invalida` (la llave está mal o fue revocada).

### 6.7 Buenas prácticas de seguridad en el producto
- La API key es un **secreto de servidor**. No va en JavaScript del navegador, ni en el repositorio.
- Guarda **tu sesión** en una cookie `httpOnly` (`SameSite=Lax`, `Secure` en producción); **no** guardes el token en `localStorage`.
- La página que recibe el POST debe responder `Referrer-Policy: no-referrer` y `Cache-Control: no-store`.
- Usa `sub` como id del estudiante/cliente; no esperes datos personales en el token.
- Si necesitas cortar al instante en acciones sensibles (descargas, exámenes), llama `validarEnLinea(token)` además de la verificación offline.

---

## 7. Qué hace "único" a un producto (la llave)
Tres cosas juntas atan un producto a tu plataforma:
1. **El slug (`aud`)**: cada token dice para qué producto es.
2. **La firma Ed25519**: solo el validador puede emitir tokens que verifican; nadie los fabrica sin la clave privada.
3. **La API key del producto**: solo el producto registrado puede renovar y validar en línea, y **solo sobre tokens de su propio `aud`**.

> **Límite honesto.** Tú controlas la **emisión** de accesos, no lo que hace el código de un producto ajeno. Si el producto es **tuyo**, basta con el SDK.
> Si algún día vendes un producto de **terceros**, ellos podrían quitar la verificación de su código; ahí haría falta un portero delante del producto (modo `proxy`,
> previsto pero **no implementado**) o entregar el contenido desde tu lado.

---

## 8. Referencia de la API

### validador (público)
| Ruta | Quién la usa | Qué hace |
|---|---|---|
| `GET /a/<token>` | Cliente | Formulario de PIN (igual para enlaces buenos y falsos) |
| `POST /a/<token>` (`pin=123456`) | Cliente | Verifica el PIN; si acierta, entrega el token al producto con POST |
| `GET /.well-known/jwks.json` | Productos / SDK | Claves públicas (activa + retirando). Cacheable 5 min |
| `POST /v1/validar` | Producto (API key) | `{"token":"…"}` → `{"valido":true,"sub","aud","exp","version_sesion"}` o `{"valido":false,"motivo":"suspendido\|revocado\|vencido\|invalido"}` |
| `POST /v1/entrar` | Producto (API key) | El PIN se pidió **dentro del producto**: `{enlace, pin, ip?}` → `{ok:true, token, exp}` o `{ok:false, error, minutos?}` |
| `POST /v1/renovar` | Producto (API key) | `{"token":"…"}` → `{"renovado":true,"token","exp","version_sesion"}` o `{"renovado":false,"motivo":…}`. No renueva tokens ya vencidos |
| `POST /v1/eventos` | **gestion** (HMAC) | Recibe eventos firmados |
| `GET /salud` · `GET /metrics` (Bearer) | Operación | Salud y métricas Prometheus |

Autenticación del producto: `Authorization: Bearer pak_…`. Errores siempre como `{ "error": "<código>", "id_peticion": "…" }`; los internos son `500 interno` sin detalles.

### gestion (panel y API, con sesión)
`POST /api/login` · `GET/POST /api/productos` · `POST /api/productos/:id` (`regenerar_api_key`) · `GET/POST /api/vendedores` ·
`GET/POST /api/asignaciones` · `POST /api/asignaciones/:id` (`ajustar_cupo`, `reponer_cupo`, `suspender`, `reactivar`, `retirar`) ·
`GET/POST /api/concesiones` (emitir) · `POST /api/concesiones/:id` (`suspender`, `reactivar`, `revocar`, `regenerar_pin`) · `GET /api/auditoria`.
Internas (con firma o secreto): `POST /api/interno/activaciones` (validador → gestion), `POST /api/cron/outbox`, `GET /api/interno/metricas`.

### Eventos entre gestion y validador
| Evento | Cuándo | Qué lleva |
|---|---|---|
| `credencial.emitida` | Se emite un acceso | id de la concesión, slug, URL de entrada, **hash** del enlace, **hash** del PIN, vencimiento, vida del token |
| `concesion.suspendida` / `reactivada` / `revocada` | Cambia el estado | id de la concesión, quién actuó, motivo |
| `credencial.pin_regenerado` | Nuevo PIN | **hash** del PIN nuevo |
| `producto.apikey_emitida` | Se registra un producto o se regenera su llave | slug y **hash** de la llave |

Cada entrega lleva `x-plataforma-firma` (HMAC-SHA-256 de `marca.cuerpo`), `x-plataforma-marca` (se rechaza fuera de ±5 min: anti-repetición) y
`x-plataforma-idempotencia` (el receptor no aplica dos veces el mismo evento). **Nunca viaja un PIN, un enlace ni un dato personal en claro.**

---

## 9. Seguridad en resumen
| Qué | Cómo |
|---|---|
| Enlace y PIN | Enlace: 256 bits aleatorios, solo su SHA-256 en la base. PIN: 6 dígitos, solo `HMAC-SHA-256(secreto, id:pin)` (con un PIN de 10⁶ valores, un hash simple se rompería al instante; el secreto vive fuera de la base) |
| Fuerza bruta | Bloqueo progresivo por credencial (la fila se bloquea mientras se verifica: intentos en paralelo no se saltan el bloqueo), límite por IP, respuesta idéntica para enlace falso y PIN malo |
| Contraseñas del personal | scrypt, sesión firmada (jose) en cookie `httpOnly; SameSite=Strict`, bloqueo progresivo, comprobación de origen (CSRF) |
| Entre servicios | HMAC con marca de tiempo (anti-repetición) + idempotencia |
| Claves de firma | Ed25519, privada cifrada con clave maestra del entorno, rotación y **retiro de emergencia** (`npm run claves:rotar -- --emergencia <kid>`) |
| Datos personales | Cifrados (AES-256-GCM) con índice ciego |
| Auditoría | Solo se agrega (trigger + permisos), cadena de hashes verificable; rechaza guardar campos con nombre de secreto |
| Secretos | Solo en variables de entorno; ni en repositorio, ni en logs, ni en auditoría. Los logs son JSON con id de petición y ocultan campos sensibles |
| Aislamiento | Dos esquemas y dos roles de Postgres que no se leen entre sí; guardianes de arquitectura en las pruebas |

---

## 10. Resiliencia: qué pasa si algo se cae
| Cae | Efecto |
|---|---|
| **gestion** | Nadie emite ni administra. **Los clientes siguen entrando** y los productos siguen validando *(probado en vivo)* |
| **validador** | No hay entradas nuevas ni renovaciones. Los productos siguen mientras su token no venza y el SDK conserva el JWKS (gracia de 1 h por defecto); pasada la gracia **deniega**, nunca deja pasar a ciegas |
| **El producto** | Solo afecta a ese producto |
| **El outbox se atrasa** | Hay un retraso entre emitir y poder entrar/cortar; alerta `gestion_outbox_edad_maxima_segundos` |

El SDK protege al producto: caché del JWKS, **una sola descarga** aunque lleguen muchas peticiones, re-descarga si aparece una clave nueva (rotación),
**circuit breaker** (5 fallos → corta 30 s) y **timeout** en cada llamada.

Resultados de carga **locales** (1 proceso, 20 clientes simultáneos): `/v1/validar` p95 ≈ 16 ms, `/v1/renovar` ≈ 20 ms, portal con PIN ≈ 25 ms (objetivo del plan: p95 < 100 ms).
No son cifras de producción.

---

## 11. Migrar los accesos que ya existen en microcurso
`npm run migrar -- importar` copia vendedores, administradores y accesos **sin que nadie cambie su enlace ni su PIN**: el token (SHA-256) y el PIN
(`HMAC(clave, id:pin)`) usan la misma fórmula en ambos sistemas; basta con que `PIN_HMAC_SECRETO` sea la `CLAVE_SERVIDOR` de microcurso
(`--comprobar-pin` aborta si no coincide). Es idempotente, lee el origen en solo lectura, manda las credenciales por el outbox normal y
`npm run migrar -- verificar` compara **hash por hash**. No borra nada en microcurso. Detalle y marcha atrás: [RUNBOOK.md §4](RUNBOOK.md).

---

## 12. Lo que NO incluye (a propósito o pendiente)
- **Modos `api` y `proxy`** del plan: no implementados (los productos son propios y basta el modo `jwt` con el SDK).
- **Paquetes de productos con un solo enlace** y **"Mi portal"** (agrupar los accesos de una persona): previstos para más adelante.
- **Despliegue real** en Neon y Vercel (incluido el cron en el plan gratuito) y **carga real** contra infraestructura: pendientes.
- **El corte en producción de microcurso** (retirar sus tablas de accesos viejas): paso posterior y manual, después de operar en modo `plataforma` sin incidencias.
- El límite de peticiones por IP es **en memoria** (por instancia): no sustituye al bloqueo por credencial ni al Firewall de Vercel.

---

## 13. Glosario
| Término | Significa |
|---|---|
| **Concesión** | El acceso de un cliente a un producto |
| **Credencial** | La copia de la concesión en el validador (enlace y PIN solo como hashes) |
| **Asignación** | El permiso del vendedor sobre un producto, con cupo |
| **Outbox** | Cola en la base de gestion con los eventos por entregar al validador |
| **Idempotente** | Aplicarlo dos veces da el mismo resultado que una |
| **JWT / JWKS** | El token firmado / la lista pública de claves para verificarlo |
| **`kid`** | Identificador de la clave que firmó (permite rotarlas) |
| **`aud` / `sub`** | Para qué producto es el token / el id opaco de la concesión |
| **API key (llave del producto)** | Secreto del producto para renovar y validar; solo se guarda su hash |
| **HMAC** | Firma con secreto compartido (entre servicios y para el PIN) |
| **Gracia** | Tiempo que el SDK sigue usando las claves en caché si el validador no responde |
