import type { ReglaRitmo } from "@plataforma/contratos";

// El limitador es común (contratos); aquí solo están las reglas de gestion.
export { crearLimitador, ipDe, type Limitador, type ReglaRitmo } from "@plataforma/contratos";
export const REGLAS_RITMO = {
  login: { max: 10, ventanaSegundos: 60 },
  escritura: { max: 60, ventanaSegundos: 60 },
  lectura: { max: 240, ventanaSegundos: 60 },
  interno: { max: 600, ventanaSegundos: 60 },
  // Es un solo servidor nuestro (todas las charlas llegan con su misma IP), con firma y clave.
  agente: { max: 3000, ventanaSegundos: 60 },
  publico: { max: 240, ventanaSegundos: 60 },
} as const satisfies Record<string, ReglaRitmo>;
