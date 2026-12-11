# @plataforma/sdk

Librería que usa un **producto** para saber si quien entra tiene acceso vigente. Verifica el token de acceso (JWT) con la
clave pública del validador, **sin llamar a la plataforma en cada uso**.

```ts
import { crearValidador } from "@plataforma/sdk";

const acceso = crearValidador({
  validadorUrl: "https://acceso.tudominio.com",
  issuer: "https://acceso.tudominio.com",   // VALIDADOR_ISSUER
  audience: "mi-producto",                   // el slug del producto: solo se aceptan tokens con este `aud`
  apiKey: process.env.PRODUCTO_API_KEY,      // opcional (solo servidor): para renovar y validar en línea
});

const r = await acceso.verificar(tokenRecibido);
if (!r.valido) return denegar(r.motivo);     // r.sub = id opaco de la concesión (sin datos personales)
```
Ejemplo completo y probado: [`ejemplo/producto-prueba.ts`](ejemplo/producto-prueba.ts) (`pnpm --filter @plataforma/sdk run ejemplo`).

## Cómo encaja
1. El cliente abre su enlace en el **portal del validador**, escribe su PIN y el portal entrega el token al producto con un
   `POST` (`access_token`) a la URL del producto (`producto_origen`). El token no viaja en la URL.
2. El producto lo verifica con `verificar(token)` y abre **su propia sesión local** (que puede durar mucho más que el token).
3. Mientras el token es reciente no se consulta a nadie. Cuando le queda poca vida, el producto llama a `renovar(token)`
   (con su API key) y recibe uno nuevo **sin pedir el PIN otra vez**: el cliente no lo nota.

## ⚠️ Límite de la revocación (léelo)
El token **solo prueba "esta persona tiene acceso vigente ahora"** y es de vida corta (900 s por defecto; configurable por
producto entre 60 y 86 400 s). Por eso:

> **Una suspensión o revocación se nota, como máximo, cuando el token vence o en la siguiente renovación** (lo que ocurra primero).

Durante ese lapso `verificar` (offline) seguirá aceptando el token: no sabe nada de la revocación, por diseño. Si necesitas
cortar al instante, usa `validarEnLinea(token)` (consulta el estado actual; requiere `apiKey`) en las acciones sensibles, o un
`ttl` más corto para ese producto. A más corto el token, más rápido se nota y más llamadas de renovación hay.

## API
| Función | Qué hace | ¿Llama a la plataforma? |
|---|---|---|
| `verificar(token)` | Firma EdDSA, `typ: at+jwt`, `iss`, `aud`, `exp`, `sub`, `jti`. Devuelve `{ valido: true, sub, exp, … }` o `{ valido: false, motivo }` | Solo para bajar/renovar el JWKS (cacheado) |
| `renovar(token)` | Token nuevo antes de que venza; falla si la credencial ya no está vigente o el token ya venció | Sí (`POST /v1/renovar`) |
| `entrar({ enlace, pin, ip })` | El cliente escribió el PIN en la pantalla **del producto**: el validador lo verifica, bloquea los intentos y decide el estado. Devuelve el token si acertó (`{ ok: true, token, exp }`) o `{ ok: false, error }` (`credenciales`, `bloqueado` + `minutos`, `suspendido`, `revocado`, `vencido`, `validador_no_disponible`, `api_key_invalida`) | Sí (`POST /v1/entrar`) |
| `validarEnLinea(token)` | ¿Vale AHORA? Se nota la suspensión/revocación al instante | Sí (`POST /v1/validar`) |

Motivos de `verificar`: `token_vencido`, `aud_invalido` (token de otro producto), `iss_invalido`, `typ_invalido`,
`alg_invalido` (incluye `none`), `firma_invalida`, `clave_no_encontrada`, `validador_no_disponible`.

## Resiliencia
- **JWKS en caché** (5 min por defecto) y **una sola descarga** aunque lleguen muchas peticiones a la vez.
- **Stale-if-error con gracia** (`graciaSegundos`, 1 h por defecto): si el validador no responde se sigue con la última clave
  conocida. Pasada la gracia **no se concede acceso a ciegas**: `validador_no_disponible`.
- **Rotación de claves**: un token con `kid` desconocido provoca una nueva descarga del JWKS (máximo una cada 30 s), así no
  hace falta reiniciar el producto cuando el validador rota.
- **Circuit breaker** en todas las llamadas (5 fallos seguidos → se corta 30 s y se responde al instante) y **timeout**
  (`timeoutMs`, 3 s) aunque `fetch` ignore la señal de aborto.
- Sin dependencias de base de datos: solo `jose` (el SDK es autónomo; se instala sin el resto del monorepo).

## Seguridad
- `apiKey` es un secreto de **servidor**: nunca la pongas en JavaScript del navegador ni en el repositorio.
- No guardes el token en `localStorage`; abre una sesión de servidor con cookie `HttpOnly`.
- Responde `Referrer-Policy: no-referrer` en la página que recibe el `POST`.
