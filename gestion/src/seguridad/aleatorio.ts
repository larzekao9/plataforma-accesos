import { nuevaApiKey } from "@plataforma/contratos";
import { randomBytes, randomInt, randomUUID } from "node:crypto";

/** El azar entra por aquí: las pruebas inyectan un generador determinista. */
export interface Generador {
  /** 256 bits en base64url (43 caracteres): el token del link. */
  token(): string;
  /** 6 dígitos con ceros a la izquierda. */
  pin(): string;
  /** API key de un producto (`pak_` + 256 bits): se muestra UNA vez. */
  apiKey(): string;
  /** Id (uuid v4) de una concesión nueva. */
  uuid(): string;
  /** Sufijo aleatorio para claves de idempotencia de eventos. */
  sufijo(): string;
}

export const generadorSeguro: Generador = {
  token: () => randomBytes(32).toString("base64url"),
  pin: () => String(randomInt(0, 1_000_000)).padStart(6, "0"),
  apiKey: () => nuevaApiKey(),
  uuid: () => randomUUID(),
  sufijo: () => randomBytes(6).toString("hex"),
};
