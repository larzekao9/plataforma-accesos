# Cómo crear un producto digital nuevo

Guía para conectar un curso, página o herramienta a la plataforma de accesos. La plataforma decide **quién** entra; el producto solo muestra el contenido y comprueba el token.

## 1. Las piezas

| Pieza | Qué hace |
|---|---|
| `gestion` (puerto 3100) | Panel: productos, vendedores, cupos y accesos |
| `validador` (puerto 3001) | Comprueba enlace y PIN, firma los tokens |
| `outbox` | Lleva los cambios de `gestion` al `validador` |
| `sdk` | Librería que usa el producto para comprobar el token |
| Tu producto | Recibe el token, abre su sesión y muestra el contenido |

## 2. Cómo se valida un acceso

```
Administrador o vendedor ── emite ──▶ gestion ── outbox ──▶ validador
                                        │
                                        └─▶ enlace + PIN (se muestran una sola vez)

Cliente ── abre el enlace y escribe el PIN ──▶ validador
validador ── POST access_token ──▶ tu producto (/entrar)
tu producto ── verifica el token ──▶ abre su sesión ──▶ contenido
tu producto ── renueva el token antes de que venza ──▶ validador
```

- **Enlace y PIN:** solo se guardan sus hashes. Si se pierden, se regenera el PIN o se emite otro acceso.
- **Intentos fallidos:** desde el tercero seguido, el PIN se bloquea 1, 2, 4… minutos, hasta 60.
- **Token:** JWT firmado (EdDSA). Dura 900 s por defecto, configurable entre 60 y 86 400.
  - `aud`: el slug del producto. Un token de otro producto se rechaza.
  - `sub`: identificador del acceso. No trae datos personales.
  - `iss`: `https://acceso.kaxor.online`.
- **Suspender o revocar:** se nota como máximo cuando el token vence o se renueva.
- **Quién emite:** el vendedor, sobre su cupo, o el administrador directamente desde **Accesos → Emitir acceso**.

## 3. Registrar el producto en el panel

En **Productos → Registrar nuevo producto**:

| Campo | Qué poner |
|---|---|
| Nombre del producto | El que verá el cliente |
| Identificador (slug) | Corto y sin espacios, por ejemplo `curso-robotica` |
| Tipo de producto | Curso digital, Sitio HTML protegido o Producto externo |
| URL del producto | La URL que recibirá el token, por ejemplo `https://robotica.kaxor.online/entrar` |
| Vigencia del acceso | Vitalicia o por días |
| Vida del token (s) | 900 está bien |
| ¿Dónde se pide el PIN? | En el portal de la plataforma (recomendado) |

Al guardar aparece la **llave del producto** (`pak_…`). Se muestra una sola vez.

## 4. Dónde alojarlo

El dominio `acceso.kaxor.online` solo publica el portal (`/a/…`) y la clave pública (`/.well-known/jwks.json`). Las rutas `/v1/renovar`, `/v1/validar` y `/v1/entrar` **no responden desde internet**.

| Dónde está el producto | Qué puede usar |
|---|---|
| En el mismo servidor (recomendado) | Todo, con `VALIDADOR_URL=http://127.0.0.1:3001` |
| Fuera del servidor (Vercel u otro) | Solo `verificar`. No puede renovar ni validar en línea, y el PIN debe pedirse en el portal |

## 5. Variables del producto

```
VALIDADOR_URL=http://127.0.0.1:3001
VALIDADOR_ISSUER=https://acceso.kaxor.online
PRODUCTO_SLUG=curso-robotica
PRODUCTO_API_KEY=pak_…
```

La llave va solo en el servidor: nunca en el navegador ni en el repositorio.

## 6. Instalar el SDK

Desde `plataforma-accesos`:

```bash
pnpm run sdk:exportar ../mi-producto/vendor/plataforma-sdk
```

En el proyecto nuevo:

```bash
pnpm add ./vendor/plataforma-sdk
```

## 7. Código mínimo

```ts
import { crearValidador } from "@plataforma/sdk";

const acceso = crearValidador({
  validadorUrl: process.env.VALIDADOR_URL!,
  issuer: process.env.VALIDADOR_ISSUER!,
  audience: process.env.PRODUCTO_SLUG!,
  apiKey: process.env.PRODUCTO_API_KEY,
});

// POST /entrar: aquí llega el cliente desde el portal
const token = String((await request.formData()).get("access_token") ?? "");
const r = await acceso.verificar(token);
if (!r.valido) return new Response("Acceso denegado", { status: 401 });
// Guarda { token, exp, sub } en una sesión del servidor con cookie HttpOnly y redirige al contenido.

// En las páginas protegidas, cuando al token le quede poco:
const nuevo = await acceso.renovar(token);
if (nuevo.renovado) {
  // guarda nuevo.token y nuevo.exp
} else if (nuevo.motivo !== "validador_no_disponible") {
  // suspendido, revocado o vencido: cierra la sesión
}
```

Ejemplo completo y probado: [`sdk/ejemplo/producto-prueba.ts`](../sdk/ejemplo/producto-prueba.ts). Referencia del SDK: [`sdk/README.md`](../sdk/README.md).

## 8. Lista de comprobación

- [ ] Producto registrado y llave guardada.
- [ ] Ruta `POST /entrar` que verifica el token y abre sesión.
- [ ] El contenido no se ve sin sesión, tampoco los archivos estáticos.
- [ ] Renovación del token antes de que venza.
- [ ] Emitir un acceso de prueba, entrar con enlace y PIN, y después revocarlo.
