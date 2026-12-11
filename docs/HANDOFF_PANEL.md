# Handoff de front: rediseño del panel de la plataforma de accesos (para Google Stitch)

> **Para la IA / diseñador que reciba esto:** el panel **ya está construido y funciona** (lógica, seguridad, permisos y API probados). Tu trabajo **no es rehacer el sistema**:
> es **rediseñar el front** (visual, UX, jerarquía, responsive, estados) **sin cambiar lo que hace ni sus reglas de seguridad**. Mantén los nombres de acciones, los
> contratos de la API y los flujos de "mostrar una sola vez". Cuando algo de este documento diga **"NO CAMBIAR"**, es una regla de seguridad o de negocio.

**Actualizado:** 2026-11-15 · Repo: `larzekao9/plataforma-accesos` · Rama `main`.

> **ESTADO: el rediseño de Stitch YA SE IMPLEMENTÓ en el panel** (referencias de diseño en [`diseno-stitch/`](diseno-stitch/): una carpeta por pantalla con `screen.png` y `code.html`, y `DESIGN.md` con el sistema). Adaptaciones: Tailwind v4 + tipografías (Inter, JetBrains Mono) e íconos (lucide) **autoalojados** por la CSP; se quitó lo que el diseño inventaba y el sistema no tiene (algoritmos criptográficos, editar productos, hash/JSON por evento, búsqueda por PIN, "renovar acceso"); todo con datos reales. El resto de este documento queda como especificación de comportamiento.
Documentos hermanos: [`GUIA_COMPLETA.md`](GUIA_COMPLETA.md) (cómo funciona todo), [`PRUEBA_LOCAL.md`](PRUEBA_LOCAL.md) (cómo levantarlo con datos de ejemplo).

---

## 1. Qué es el panel y quién lo usa
El **panel de gestión** es donde se **crean y controlan los accesos** a los productos digitales (cursos, HTML protegidos…). No es una tienda ni un cobro.

| Usuario | Qué hace en el panel | Dónde y cómo lo usa (suposición razonable: confírmala) |
|---|---|---|
| **Vendedor** | Emite accesos de **los productos que el administrador le asignó** (dentro de su cupo), copia el enlace y el PIN para mandarlos por WhatsApp, suspende o pide un PIN nuevo **solo de los que él emitió** | **Celular**, entre conversaciones de venta. Tareas rápidas, 1 mano, conexión irregular |
| **Administrador** | Registra productos (y recibe su llave), crea vendedores, les asigna productos **con cupo**, ajusta/repone cupo, suspende/reactiva/revoca **cualquier** acceso, revisa la **auditoría** | **Computadora** principalmente; a veces celular |

> **Prioridades de diseño:** (1) que el **vendedor emita un acceso en 3 toques** y copie enlace y PIN sin errores; (2) que el **administrador vea de un vistazo** cupos, estados y qué requiere atención;
> (3) que las **acciones destructivas** (revocar, retirar) se sientan serias y se confirmen; (4) **mobile first** para el vendedor.

## 2. Stack y restricciones técnicas (no cambiar sin avisar)
- **Next.js 16** (App Router) + **React 19** + **TypeScript**. El panel es **un componente cliente** (`"use client"`) que llama a una **API JSON** propia con `fetch`. El `AGENTS.md`/documentación de Next de este proyecto avisa de cambios incompatibles: lee `node_modules/next/dist/docs/` antes de tocar APIs de Next.
- **CSS plano** en `gestion/src/app/globals.css` con variables CSS (no hay Tailwind ni librería de componentes). Puedes proponer introducir una, pero el resultado debe ser fácil de integrar.
- **Política de seguridad de contenido (CSP) estricta** (`gestion/next.config.ts`): `default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'`.
  **Consecuencias para el diseño:** nada de CDN externos (ni Google Fonts por `<link>`, ni íconos desde CDN, ni imágenes de otros dominios). **Las tipografías e íconos deben ir autoalojados** (p. ej. `next/font` o archivos propios) y las imágenes, locales o SVG inline.
- **Capas vigiladas por pruebas:** los componentes de `gestion/src/componentes/` **solo pueden importar `react`, `next` y archivos de su propia carpeta** (nunca código de servidor, base de datos ni de otras capas). Si agregas archivos, déjalos en `componentes/`.
- **Idioma:** todo en **español** (textos de interfaz, comentarios y mensajes).
- **Modo oscuro:** ya existe vía `prefers-color-scheme`; debe seguir funcionando.

## 3. Diseño actual (punto de partida, muy básico)
Variables en `globals.css` (claro / oscuro):

| Variable | Claro | Oscuro | Uso |
|---|---|---|---|
| `--fondo` | `#f6f7f9` | `#0f1115` | fondo de página |
| `--tarjeta` | `#ffffff` | `#181b22` | tarjetas y tablas |
| `--texto` / `--suave` | `#16181d` / `#5b6270` | `#eceef2` / `#9aa2b1` | texto principal / secundario |
| `--borde` | `#dfe2e8` | `#2b303b` | bordes |
| `--primario` | `#1f4fd8` | `#6d8dff` | botones, pestaña activa |
| `--ok` / `--aviso` / `--peligro` | `#1b7a3d` / `#8a5a00` / `#b3261e` | `#6fd08c` / `#f0c36a` / `#ff8a80` | estados |

Tipografía: la del sistema. Radio 10 px. Un solo ancho máximo de 1080 px. **Hay libertad total para proponer una identidad nueva** (sobria, de "back-office" moderno).
Referencia opcional de marca: `microcurso` usa el sistema "Brainy Pop" (violeta `#7880e9`, lima/coral de acento, Plus Jakarta Sans); no es obligatorio parecerse, pero conviene que **el panel y el producto se sientan de la misma familia** sin ser infantiles: el panel es una herramienta de trabajo.

Cómo se ve hoy: barra superior (título, nombre y rol, botón *Salir*), **pestañas** por rol, **tarjetas** con formularios en cuadrícula, y **tablas** con botones pequeños al final de cada fila. En celular las tablas hacen scroll horizontal (**el principal punto débil**).

## 4. Mapa de pantallas
Código: `gestion/src/componentes/panel.tsx` (todas las pestañas), `gestion/src/app/login/page.tsx` (login), `gestion/src/componentes/api.ts` (cliente y textos de error).

```
/login  ──►  /  (Panel)
                ├─ Administrador:  Asignaciones · Accesos · Productos · Vendedores · Auditoría
                └─ Vendedor:       Mis productos · Mis accesos
```

### 4.1 Login — `/login`
- Campos: **Usuario**, **Contraseña**. Botón **Entrar** (estado "Entrando…").
- Errores (texto actual): `Usuario o contraseña incorrectos.` · `Demasiados intentos. Vuelve a probar en N minuto(s)` (bloqueo progresivo) · `Demasiadas peticiones; espera un momento.` · `No se pudo conectar.`
- **NO CAMBIAR:** el mismo mensaje para usuario inexistente y contraseña errónea (no revelar cuál falló); `autocomplete` correcto (`username`, `current-password`).

### 4.2 Estructura común (después de entrar)
- Cabecera: título "Gestión de accesos", **nombre** y **rol** de quien entró, botón **Salir**.
- **Pestañas** según el rol (arriba). Un **área de error** global (`role="alert"`) bajo las pestañas.
- Cada pestaña tiene sus propios estados: **cargando** ("Cargando…"), **vacío** (mensaje por pantalla), **error** (texto rojo), **lista**.

### 4.3 VENDEDOR · "Mis productos" (la pantalla más importante)
Lista de **asignaciones** (los productos que el administrador le dio).
| Campo | Ejemplo |
|---|---|
| Producto | Microcurso (demo local) |
| Cupo usado | `4 / 30` |
| Vence | `—` o fecha |
| Estado | `ACTIVA` |
| Acción | **Emitir acceso** (deshabilitado si el cupo se agotó o la asignación no está `ACTIVA`) |

Vacío: *"El administrador todavía no te asignó ningún producto."*

**Flujo "Emitir acceso" (hoy con `prompt()` nativo → rediseñar como diálogo):**
1. Toque en **Emitir acceso** → pide el **nombre del cliente (opcional)**.
2. Se emite (una llamada) y aparece la **tarjeta "Acceso emitido"** (§5.1): **enlace** y **PIN**, botones **Copiar enlace** / **Copiar PIN**, nota de que **se muestra UNA sola vez**, y botón **Ya lo copié**.
3. El estado del acceso pasa de `ACTIVANDO` a `ACTIVA` en segundos (el vendedor lo ve en "Mis accesos").

Errores que debe poder mostrar bien: *"El cupo de esta asignación se agotó."*, *"La asignación no está activa: no se pueden emitir accesos."*, *"La asignación venció."*, *"Esa emisión ya se hizo (el PIN y el enlace solo se muestran una vez)."*

### 4.4 VENDEDOR · "Mis accesos"
Tabla de los accesos de **sus** asignaciones (más recientes primero, hasta 200).
| Campo | Ejemplo |
|---|---|
| Producto | `microcurso-local` |
| Cliente | `Ana Pérez` o `—` |
| Emitido | fecha y hora |
| Vence | fecha o `vitalicio` |
| Estado | `ACTIVANDO` · `ACTIVA` · `SUSPENDIDA` · `VENCIDA` · `REVOCADA` |
| Acciones | **Suspender** (si `ACTIVA` y es suyo, pide motivo) · **Nuevo PIN** (si es suyo y no está revocado/vencido; confirma y muestra el PIN nuevo **una sola vez**) |

El vendedor **no ve** Reactivar ni Revocar (solo el administrador).

### 4.5 ADMINISTRADOR · "Asignaciones"
- **Formulario "Asignar producto a un vendedor"**: Producto (lista de activos), Vendedor (lista de activos), **Cupo** (número, por defecto 10), **Vence** (fecha, opcional) → **Asignar**.
- **Tabla**: Producto · Vendedor · Cupo (`usado / total`) · Vence · Estado · Acciones: **Emitir acceso** (también puede), **Cupo** (cambiar total), **Reponer** (devolver N cupos, con motivo), **Suspender** / **Reactivar**, **Retirar** (confirma: *"los accesos ya emitidos NO se tocan; solo se impide emitir nuevos"*).
- Estados de asignación: `ACTIVA` · `SUSPENDIDA` · `RETIRADA` (terminal).
- Oportunidad de diseño: **barra de uso del cupo** (hoy solo texto `usado / total`), alerta visual cuando quede poco cupo.

### 4.6 ADMINISTRADOR · "Accesos"
La misma tabla de 4.4, pero **de todos los vendedores**, y con **Reactivar** (si `SUSPENDIDA`) y **Revocar** (si no está revocada; pide motivo y confirma: *"Revocar es definitivo y NO devuelve el cupo"*).
Oportunidad: **buscar/filtrar** por cliente, producto o estado (hoy no hay; se puede filtrar en el cliente sobre las 200 filas).

### 4.7 ADMINISTRADOR · "Productos"
- Tarjeta **"Llave del producto"** (§5.2): aparece al registrar un producto o al pedir una **Nueva llave**.
- **Formulario "Registrar producto"**: Identificador (slug, ej. `microcurso`), Nombre, Tipo (`curso` / `html` / `externo`), **URL del producto** (donde el portal entrega el token), Vigencia (`vitalicia` o **por días** → aparece "Días"), **Vida del token (s)** (60–86 400, por defecto 900) → **Crear**.
- **Tabla**: Producto (nombre + slug) · Tipo · Vigencia · Token (s) · Estado (`ACTIVO` / `PAUSADO` / `ARCHIVADO`) · **Nueva llave** (confirma: *"la anterior dejará de funcionar"*).

### 4.8 ADMINISTRADOR · "Vendedores"
- **Formulario "Nuevo vendedor"**: Usuario (mín. 3), Nombre, Contraseña inicial (mín. 10) → **Crear**. Error posible: *"Ese usuario ya existe."*
- **Tabla**: Nombre · Usuario · Estado (`ACTIVO` / `SUSPENDIDO`). (No hay acciones sobre vendedores en esta versión.)

### 4.9 ADMINISTRADOR · "Auditoría"
- Sello arriba: **"Cadena de hashes: íntegra · N registros"** (verde) o **"ROTA en el registro #N"** (rojo, es un incidente de seguridad: debe llamar la atención).
- Tabla (últimos 200, más recientes primero): **#** · **Cuándo** · **Quién** (rol + id corto) · **Acción** (`concesion.emitida`, `asignacion.otorgada`, `producto.creado`, …) · **Objeto** (tipo + id corto).
- Oportunidad: traducir las acciones técnicas a frases legibles ("Ana (vendedora) emitió un acceso a Microcurso") **sin perder el nombre técnico** (mostrarlo como detalle).

## 5. Las dos tarjetas de "se muestra UNA sola vez" (críticas)
### 5.1 "Acceso emitido: <producto>"
- Muestra **Enlace** (`http://…/a/<43 caracteres>`) y **PIN** (6 dígitos) en bloques **monoespaciados**, fáciles de seleccionar.
- **Copiar enlace**, **Copiar PIN** (cambian a "Copiado"), y texto: *"Se muestra UNA sola vez. Cópialo ahora y envíaselo al cliente; la plataforma no guarda el enlace ni el PIN en claro."*
- Línea de contexto: *"Vence: nunca (vitalicio)"* o fecha · *"El acceso queda 'ACTIVANDO' unos segundos…"*
- Botón **Ya lo copié** (cierra y descarta para siempre).
- **Idea útil:** un botón **"Copiar mensaje para WhatsApp"** que arme un texto listo (enlace + PIN + instrucción). *(Solo del lado del cliente; los secretos ya están en pantalla.)*

### 5.2 "Llave del producto: <producto>" (solo administrador)
Muestra `pak_…` (llave del producto), con la nota de que es lo que prueba que **solo ese producto** puede validar con la plataforma, que va en el **servidor** del producto (`PLATAFORMA_API_KEY`) y **nunca** en el navegador ni el repositorio. Botón **Ya la guardé**.

> **NO CAMBIAR (reglas de seguridad de estas tarjetas):**
> - Los secretos **no se guardan** en `localStorage`, `sessionStorage`, URL ni cookies; viven solo en el estado de React hasta que se cierran.
> - Al cerrar (o recargar) **no hay forma de volver a verlos**; el diseño debe dejar claro ese carácter irrepetible y que **hay que copiarlos antes de cerrar**.
> - No imprimirlos en consola ni en elementos accesibles fuera de la tarjeta; pueden verse en pantalla (el usuario los necesita).

## 6. Diálogos nativos actuales que hay que rediseñar
Hoy se usan `window.prompt()` y `window.confirm()` (feos, no accesibles, bloquean el hilo). Reemplázalos por **diálogos/hojas propias** accesibles (foco atrapado, `Esc`, botón primario claro, destructivo en rojo):

| Acción | Hoy | Debe pedir |
|---|---|---|
| Emitir acceso | `prompt` | Nombre del cliente (opcional) |
| Cupo | `prompt` | Nuevo cupo total (entero ≥ lo ya usado) |
| Reponer | 2 `prompt` | Cantidad (entero > 0, ≤ lo usado) + **motivo** (≥ 3 letras) |
| Suspender acceso | `prompt` | **Motivo** (≥ 3 letras) |
| Revocar acceso | `prompt` + `confirm` | **Motivo** + confirmación: *"Revocar es definitivo y NO devuelve el cupo"* |
| Retirar asignación | `confirm` | Confirmación: *"…los accesos ya emitidos NO se tocan"* |
| Nuevo PIN | `confirm` | Confirmación: *"el PIN actual dejará de servir"* |
| Nueva llave | `confirm` | Confirmación: *"la anterior dejará de funcionar"* |

## 7. Estados y colores (semántica a respetar)
| Estado | Dónde | Tono |
|---|---|---|
| `ACTIVA`, `ACTIVO` | asignación, concesión, producto, vendedor | **verde** |
| `ACTIVANDO` | concesión recién emitida | **ámbar** (transitorio; pasa a ACTIVA solo) |
| `SUSPENDIDA`, `SUSPENDIDO`, `PAUSADO` | asignación, concesión, vendedor, producto | **ámbar** |
| `REVOCADA`, `RETIRADA`, `VENCIDA`, `ARCHIVADO` | terminales | **rojo / gris apagado** |

No dependas **solo del color**: incluye texto o ícono (accesibilidad).

## 8. Datos reales para maquetar (formas exactas de la API)
```jsonc
// GET /api/asignaciones
{ "id":"…", "productoSlug":"microcurso-local", "productoNombre":"Microcurso (demo local)", "vendedor":"Vendedor de la demo",
  "cupoTotal":30, "cupoUsado":4, "vence":null, "estado":"ACTIVA" }
// GET /api/concesiones
{ "id":"…", "productoSlug":"microcurso-local", "estado":"ACTIVA", "vence":null, "creadoEn":"2026-11-15T16:20:00Z",
  "titular":"Ana Pérez", "puedeSuspender":true }
// GET /api/productos
{ "id":"…", "slug":"microcurso-local", "nombre":"Microcurso (demo local)", "tipo":"curso", "vigenciaTipo":"vitalicia",
  "vigenciaDias":null, "ttl":60, "estado":"ACTIVO" }
// GET /api/vendedores
{ "id":"…", "usuario":"demo-vendedor", "nombre":"Vendedor de la demo", "estado":"ACTIVO" }
// GET /api/auditoria
{ "filas":[{ "id":27, "actorId":"…", "actorRol":"vendedor", "accion":"concesion.emitida", "objetoTipo":"concesion", "objetoId":"…", "en":"…" }],
  "cadena":{ "ok":true, "filas":27 } }
// POST /api/concesiones  →  201 (los secretos solo vienen aquí)
{ "concesion_id":"…", "estado":"ACTIVANDO", "enlace":"http://localhost:3001/a/<43 caracteres>", "pin":"827985", "vence":null }
```
**Contrato de la API (NO CAMBIAR):** rutas, métodos y nombres de campos. Errores siempre `{ "error": "<código>", "mensaje"?: "…", "id_peticion": "…" }` (el cliente traduce el código a texto en `api.ts`).
Textos de error actuales (puedes mejorar el tono, no los códigos): credenciales, bloqueado, demasiadas_peticiones, sesion, sin_permiso, cupo_agotado, asignacion_no_activa, asignacion_vencida, transicion_invalida, entrada, conflicto, usuario_ocupado, ya_emitida, no_disponible, interno.

## 9. Accesibilidad y responsive (obligatorio)
- **Contraste AA** en claro y oscuro; **foco visible**; navegación completa por **teclado**; objetivos táctiles ≥ 44 px en móvil.
- Pestañas con `role="tablist"/"tab"` y `aria-selected` (ya están); diálogos con `role="dialog"`, foco atrapado y retorno de foco; mensajes de error con `role="alert"`.
- Respeta `prefers-reduced-motion` y `prefers-color-scheme`.
- **Móvil (320–430 px):** reemplaza el scroll horizontal de las tablas por **tarjetas apiladas** (una por fila, con estado y acciones visibles); acciones frecuentes al alcance del pulgar; el botón **Emitir acceso** debe ser el elemento más prominente para el vendedor (considera una barra inferior fija).
- **Escritorio:** tablas densas con filas más claras, columnas ordenables o filtros, panel de resumen arriba (cupos por vencer, accesos `ACTIVANDO` atascados, etc.).

## 10. Portal del cliente (secundario, pero también rediseñable)
Lo ve el **cliente final** al abrir el enlace que le mandó el vendedor, **casi siempre desde WhatsApp en el celular**. Vive en el servicio `validador` (HTML simple, **sin JavaScript propio**, CSS en línea; CSP `default-src 'none'; style-src 'unsafe-inline'`, así que **cero recursos externos**: tipografías del sistema o incrustadas, íconos SVG inline). Código: `validador/src/web/paginas.ts`.

| Pantalla | Cuándo | Texto actual |
|---|---|---|
| **Ingresa tu PIN** | `GET /a/<token>` | "Escribe el PIN de 6 dígitos que te dieron junto con el enlace." Campo numérico grande (6 dígitos, `autocomplete="one-time-code"`), botón **Entrar** |
| **PIN incorrecto** | PIN malo | Mismo formulario con *"PIN incorrecto."* (igual para enlace falso: **no revelar si el enlace existe**) |
| **PIN con formato inválido** | ≠ 6 dígitos | *"El PIN son 6 dígitos."* |
| **Demasiados intentos** | bloqueo progresivo | *"Vuelve a probar en N minuto(s)."* |
| **Acceso no disponible** | suspendido / revocado / vencido (solo tras acertar el PIN) | *"Este acceso está suspendido. Contacta a quien te lo entregó."* · *"Este acceso fue revocado."* · *"Este acceso venció. Contacta a quien te lo entregó para renovarlo."* |
| **Enlace no válido** | token mal formado | *"Revisa que copiaste el enlace completo."* |
| **Entrando…** | PIN correcto (se envía solo un `<form>` al producto) | *"Te llevamos a tu producto."* |

**NO CAMBIAR:** la pantalla de PIN no debe distinguir enlace inexistente de PIN malo; el formulario de salida (`access_token` por POST) debe seguir siendo un `<form method="post">` que se envía solo; debe seguir funcionando con `<noscript>`.
Para el estilo de estos estados el sistema de `microcurso` ya tiene pantallas parecidas (estados con mascota "Chispa"); conviene que **el portal se sienta parte del producto que el cliente va a abrir**.

## 11. Cómo ver cada pantalla con datos
Sigue [`PRUEBA_LOCAL.md`](PRUEBA_LOCAL.md). Resumen:
```bash
pnpm run db:local && pnpm run demo:preparar     # crea usuarios, producto, cupo y llave de ejemplo
pnpm run dev:validador                          # http://localhost:3001  (portal del cliente)
pnpm run dev:gestion                            # http://localhost:3100  (el panel)
```
Usuarios de la demo: `demo-admin` / `Demo-admin-2026!` y `demo-vendedor` / `Demo-vendedor-2026!`.
Con **Emitir acceso** (vendedor) obtienes un enlace real para ver el portal. Para llenar tablas, emite varios accesos y suspende/revoca algunos.
> No existen aún capturas de las pantallas actuales ni una ruta `/preview` sin sesión (como en `microcurso`). **Sería útil** crear esas vistas previas con datos de ejemplo para iterar el diseño sin credenciales.

## 12. Archivos que vas a tocar (y los que no)
**Tocar:** `gestion/src/componentes/panel.tsx` (las pestañas; conviene **dividirlo** en un archivo por pantalla dentro de `componentes/`), `gestion/src/app/globals.css`, `gestion/src/app/login/page.tsx`, `gestion/src/app/layout.tsx` (fuentes), `gestion/src/componentes/api.ts` (solo los **textos** de `TEXTOS`), `validador/src/web/paginas.ts` (portal).
**No tocar:** `gestion/src/web/**`, `gestion/src/casos-uso/**`, `gestion/src/datos/**`, `validador/src/casos-uso/**` (lógica, permisos y base de datos), y `contratos/**` (API compartida).

**Verificación al terminar:** `pnpm run verificar` (tipos, lint, 293 pruebas y verificación SQL) debe seguir en verde; `pnpm --filter @plataforma/gestion run build` debe compilar. Hay pruebas que vigilan que los componentes no importen código de servidor y que el portal siga el contrato (por ejemplo, que el log no lleve el token).

## 13. Qué se espera de ti (entregables)
1. **Sistema de diseño** del panel (colores claro/oscuro, tipografía autoalojada, espaciado, componentes: botón, campo, tarjeta, etiqueta de estado, tabla/tarjeta responsive, diálogo, aviso, barra de cupo).
2. **Pantallas** (móvil + escritorio): login, shell con pestañas, Mis productos + diálogo de emisión + tarjeta "Acceso emitido", Mis accesos, Asignaciones, Accesos, Productos (+ tarjeta de llave), Vendedores, Auditoría; **estados** vacío, cargando y error de cada una; diálogos de la §6.
3. **Portal del cliente**: las 7 pantallas de la §10 en móvil.
4. Si entregas código: React + CSS de `gestion/` respetando §2 y §12; si entregas solo diseño: exportación + notas de implementación (medidas, tokens).

## 14. Prompts listos para pegar en Stitch
**Contexto general (pégalo primero):**
> Diseña el panel web de "Gestión de accesos", una herramienta de back-office en español para vender y controlar accesos a productos digitales. Dos roles: **Vendedor** (usa celular, emite accesos y copia un enlace y un PIN de 6 dígitos para enviarlos por WhatsApp) y **Administrador** (usa computadora: productos, vendedores, cupos, suspender/revocar, auditoría). Estilo sobrio, moderno y confiable; mobile-first; modo claro y oscuro; contraste AA; sin tipografías ni imágenes externas. Color de acción: azul o violeta; estados: verde (ACTIVA), ámbar (ACTIVANDO/SUSPENDIDA), rojo (REVOCADA/RETIRADA/VENCIDA).

**Mis productos (vendedor, móvil):**
> Pantalla móvil "Mis productos": lista de tarjetas, una por producto asignado, con nombre, barra de cupo ("4 / 30"), fecha de vencimiento, etiqueta de estado y un botón grande "Emitir acceso" (deshabilitado si el cupo se agotó). Barra inferior con dos pestañas: "Mis productos" y "Mis accesos".

**Acceso emitido (crítica):**
> Hoja/diálogo modal "Acceso emitido: Microcurso". Muestra un enlace largo y un PIN de 6 dígitos en bloques monoespaciados con botones "Copiar enlace" y "Copiar PIN" (cambian a "Copiado"), un botón "Copiar mensaje para WhatsApp", y un aviso destacado en ámbar: "Se muestra UNA sola vez. Cópialo ahora; la plataforma no lo guarda en claro." Botón final "Ya lo copié". Debe transmitir que es irrepetible.

**Mis accesos / Accesos (tarjetas en móvil, tabla en escritorio):**
> Lista de accesos con cliente, producto, fecha de emisión, vencimiento ("vitalicio" o fecha), etiqueta de estado y acciones contextuales ("Suspender", "Nuevo PIN"; para administrador también "Reactivar" y "Revocar" en rojo). En móvil cada fila es una tarjeta apilada; en escritorio, tabla con búsqueda y filtro por estado.

**Asignaciones (administrador, escritorio):**
> Tabla de asignaciones vendedor–producto con barra de uso del cupo, estado y acciones "Cupo", "Reponer", "Suspender/Reactivar" y "Retirar" (destructiva, con confirmación que explique que los accesos ya emitidos no se tocan). Formulario superior "Asignar producto a un vendedor".

**Productos + llave:**
> Pantalla "Productos" con formulario "Registrar producto" y, al crear, una tarjeta destacada "Llave del producto" que se muestra una sola vez con botón copiar y la advertencia de que va solo en el servidor del producto.

**Auditoría:**
> Línea de tiempo/tabla de auditoría con un sello superior "Cadena de hashes íntegra · 27 registros" (verde) o "ROTA" (rojo, alerta crítica), y filas con quién, qué y cuándo, mostrando una frase legible y el nombre técnico de la acción como detalle.

**Portal del cliente (móvil):**
> Siete pantallas móviles de una sola columna para el cliente que abre un enlace desde WhatsApp: "Ingresa tu PIN" (campo numérico grande de 6 casillas), "PIN incorrecto", "Demasiados intentos, vuelve a probar en N minutos", "Acceso suspendido/revocado/vencido: contacta a quien te lo entregó", "Enlace no válido" y "Entrando…". Cálido, claro y tranquilizador; sin jerga técnica.

## 15. Preguntas abiertas (decide con el dueño del producto)
1. ¿El vendedor usa **sobre todo el celular**? (Esto fija el nivel de prioridad móvil.)
2. ¿Quieres que el panel **comparta la identidad visual de `microcurso`** ("Brainy Pop") o que tenga una propia, más sobria?
3. ¿Se acepta **agregar dependencias** (librería de componentes/íconos) o debe seguir en CSS plano?
4. ¿Qué es lo primero que debe ver el **administrador** al entrar (resumen de atención, o la lista de asignaciones)?
