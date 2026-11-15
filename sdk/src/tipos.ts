// SDK del producto: verifica tokens de acceso (JWT + JWKS cacheado) y, si se quiere, consulta/renueva en el validador.
// No depende de ninguna base de datos ni de `gestion`/`validador`: solo necesita la URL del validador y el slug del producto.

export type MotivoRechazo =
  | "firma_invalida"
  | "token_vencido"
  | "aud_invalido"
  | "iss_invalido"
  | "typ_invalido"
  | "alg_invalido"
  | "clave_no_encontrada"
  | "validador_no_disponible";

export type ResultadoVerificacion =
  | {
      readonly valido: true;
      readonly sub: string;
      readonly aud: string;
      readonly iss: string;
      readonly exp: number;
      readonly iat: number;
      readonly jti: string;
      readonly kid: string;
    }
  | { readonly valido: false; readonly motivo: MotivoRechazo };

export interface ConfigValidador {
  /** URL base del validador, p. ej. https://acceso.tudominio.com (de ahí salen el JWKS y /v1/validar|renovar). */
  readonly validadorUrl: string;
  /** Emisor que firma los tokens (VALIDADOR_ISSUER del validador). */
  readonly issuer: string;
  /** Slug de este producto: solo se aceptan tokens con este `aud`. */
  readonly audience: string;
  /** API key del producto: solo hace falta para `validarEnLinea` y `renovar`. NUNCA en el navegador. */
  readonly apiKey?: string;
  /** Cada cuántos segundos volver a pedir el JWKS (300 por defecto, igual que su cache-control). */
  readonly renovarCadaSegundos?: number;
  /** Si el validador no responde, segundos que se sigue usando el último JWKS conocido (3600 por defecto). */
  readonly graciaSegundos?: number;
  /** Tiempo máximo de cada llamada al validador, en milisegundos (3000 por defecto). */
  readonly timeoutMs?: number;
  /** Reloj (pruebas). Por defecto `() => new Date()`. */
  readonly ahora?: () => Date;
  /** fetch (pruebas). Por defecto `globalThis.fetch`. */
  readonly fetch?: typeof fetch;
}

export type MotivoNoValido = "vencido" | "suspendido" | "revocado" | "invalido";

export type ResultadoEnLinea =
  | { readonly valido: true; readonly sub: string; readonly exp: number; readonly versionSesion: number }
  | { readonly valido: false; readonly motivo: MotivoNoValido | "validador_no_disponible" | "api_key_invalida" };

export type ResultadoRenovacion =
  | { readonly renovado: true; readonly token: string; readonly exp: number; readonly versionSesion: number }
  | { readonly renovado: false; readonly motivo: MotivoNoValido | "validador_no_disponible" | "api_key_invalida" };

export type ResultadoEntrada =
  | { readonly ok: true; readonly token: string; readonly exp: number }
  | { readonly ok: false; readonly error: "credenciales" | "suspendido" | "revocado" | "vencido" | "validador_no_disponible" | "api_key_invalida"; readonly minutos?: undefined }
  | { readonly ok: false; readonly error: "bloqueado"; readonly minutos: number };
