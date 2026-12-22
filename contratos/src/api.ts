import { z } from "zod";
import { FechaIsoSchema, IdSchema, PoliticaVigenciaSchema, SlugSchema, TtlTokenSchema } from "./comun.ts";

// ───────── gestion: entradas (el administrador y el vendedor) ─────────
export const TIPOS_PRODUCTO = ["curso", "html", "externo"] as const;
export const MODOS_VALIDACION = ["jwt", "api", "proxy"] as const;

export const CrearProductoSchema = z.object({
  slug: SlugSchema,
  nombre: z.string().trim().min(2).max(120),
  tipo: z.enum(TIPOS_PRODUCTO),
  modo_validacion: z.enum(MODOS_VALIDACION).default("jwt"),
  origen: z.url(),
  vigencia: PoliticaVigenciaSchema.default({ tipo: "vitalicia" }),
  ttl_token_segundos: TtlTokenSchema.default(900),
  /** Dónde se pide el PIN: en el portal de la plataforma (por defecto) o dentro del propio producto. */
  pin_en: z.enum(["portal", "producto"]).default("portal"),
  /** Base del enlace (ej. https://micurso.com/acceso). Obligatoria si el PIN se pide en el producto. */
  url_enlace: z.url().optional(),
}).refine((p) => p.pin_en === "portal" || p.url_enlace !== undefined, { message: "url_enlace es obligatoria si el PIN se pide en el producto", path: ["url_enlace"] });

export const CrearVendedorSchema = z.object({
  usuario: z.string().trim().min(3).max(60),
  nombre: z.string().trim().min(2).max(120),
  clave: z.string().min(10).max(200),
});

export const AsignarProductoSchema = z.object({
  producto_id: IdSchema,
  vendedor_id: IdSchema,
  cupo_total: z.number().int().min(0).max(1_000_000),
  vence: FechaIsoSchema.nullable().default(null),
  motivo: z.string().max(500).nullable().optional(),
});
export const AjustarCupoSchema = z.object({ cupo_total: z.number().int().min(0).max(1_000_000) });
export const ReponerCupoSchema = z.object({ cantidad: z.number().int().positive(), motivo: z.string().min(3).max(500) });

export const EmitirConcesionSchema = z.object({
  /** El vendedor emite sobre su asignación; el administrador puede indicar solo el producto. Va una de las dos. */
  asignacion_id: IdSchema.optional(),
  producto_id: IdSchema.optional(),
  /** Datos del titular: se cifran en reposo. Opcionales. */
  titular: z.object({ nombre: z.string().max(120).optional(), contacto: z.string().max(200).optional() }).optional(),
  /** El cliente que reintenta con la misma clave no emite dos veces. */
  clave_idempotencia: z.string().min(8).max(100).optional(),
}).refine((e) => (e.asignacion_id === undefined) !== (e.producto_id === undefined), { message: "indica asignacion_id o producto_id, solo uno", path: ["asignacion_id"] });
export const MotivoSchema = z.object({ motivo: z.string().min(3).max(500) });

export const LoginSchema = z.object({ usuario: z.string().min(1).max(60), clave: z.string().min(1).max(200) });

/** Respuesta de la emisión: el link y el PIN se muestran UNA sola vez; en gestion no quedan en claro. */
export const EmisionRespuestaSchema = z.object({
  concesion_id: IdSchema,
  estado: z.literal("ACTIVANDO"),
  enlace: z.url(),
  pin: z.string().regex(/^\d{6}$/),
  vence: FechaIsoSchema.nullable(),
});

// ───────── validador: portal del cliente ─────────
/** Token del link: 256 bits en base64url (43 caracteres). */
export const TokenEnlaceSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const PinSchema = z.string().regex(/^\d{6}$/);
export const PortalPinSchema = z.object({ pin: PinSchema });

// ───────── validador: POST /v1/validar (con API key del producto) ─────────
export const ValidarSolicitudSchema = z.object({ token: z.string().min(20).max(4096) });
export const ValidarRespuestaSchema = z.discriminatedUnion("valido", [
  z.object({
    valido: z.literal(true),
    sub: IdSchema,
    aud: SlugSchema,
    exp: z.number().int(),
    version_sesion: z.number().int().min(1),
  }),
  z.object({ valido: z.literal(false), motivo: z.enum(["vencido", "suspendido", "revocado", "invalido"]) }),
]);

// ───────── validador: POST /v1/entrar (el PIN se pide DENTRO del producto) ─────────
// El producto muestra su propia pantalla de PIN y se lo pasa al validador (con su API key). El validador sigue siendo quien
// verifica el PIN, aplica el bloqueo progresivo y decide el estado: la lógica NO se duplica en cada producto.
export const EntrarSolicitudSchema = z.object({
  enlace: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  pin: z.string().regex(/^\d{6}$/),
  /** IP real del cliente (la ve el producto, no el validador): sirve para el límite de ritmo por IP. Opcional. */
  ip: z.string().max(64).optional(),
});
export const EntrarRespuestaSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), token: z.string().min(20), exp: z.number().int() }),
  z.object({ ok: z.literal(false), error: z.enum(["credenciales", "bloqueado", "suspendido", "revocado", "vencido"]), minutos: z.number().int().positive().optional() }),
]);

// ───────── validador: POST /v1/renovar (API key del producto) ─────────
// El producto renueva el token ANTES de que venza, sin pedir el PIN otra vez. Un token ya vencido no se renueva.
export const RenovarSolicitudSchema = ValidarSolicitudSchema;
export const RenovarRespuestaSchema = z.discriminatedUnion("renovado", [
  z.object({ renovado: z.literal(true), token: z.string().min(20), exp: z.number().int(), version_sesion: z.number().int().min(1) }),
  z.object({ renovado: z.literal(false), motivo: z.enum(["vencido", "suspendido", "revocado", "invalido"]) }),
]);

// ───────── token de acceso (JWT) ─────────
export const TYP_TOKEN = "at+jwt" as const;
export const ReclamosAccesoSchema = z.object({
  iss: z.url(),
  /** Slug del producto. */
  aud: SlugSchema,
  /** Id opaco de la concesión: el producto no recibe datos personales. */
  sub: IdSchema,
  iat: z.number().int(),
  exp: z.number().int(),
  jti: z.string().min(16),
});
export type ReclamosAcceso = z.infer<typeof ReclamosAccesoSchema>;

// ───────── JWKS público ─────────
export const JwkPublicaSchema = z.looseObject({
  kty: z.string(),
  kid: z.string(),
  alg: z.enum(["EdDSA", "ES256"]),
  use: z.literal("sig"),
});
export const JwksSchema = z.object({ keys: z.array(JwkPublicaSchema) });

// ───────── gestion: acciones sobre una asignación o una concesión existente ─────────
export const AccionAsignacionSchema = z.discriminatedUnion("accion", [
  z.object({ accion: z.literal("ajustar_cupo"), cupo_total: z.number().int().min(0).max(1_000_000) }),
  z.object({ accion: z.literal("reponer_cupo"), cantidad: z.number().int().positive(), motivo: z.string().min(3).max(500) }),
  z.object({ accion: z.literal("suspender") }),
  z.object({ accion: z.literal("reactivar") }),
  z.object({ accion: z.literal("retirar") }),
]);

export const AccionConcesionSchema = z.object({
  accion: z.enum(["suspender", "reactivar", "revocar", "regenerar_pin"]),
  motivo: z.string().min(3).max(500).optional(),
});

export const AccionProductoSchema = z.object({ accion: z.literal("regenerar_api_key") });
