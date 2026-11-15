-- Esquema "validacion": dueño = servicio validador. gestion NO tiene acceso;
-- le manda eventos firmados y el validador los aplica.
CREATE SCHEMA IF NOT EXISTS validacion;

CREATE TABLE validacion.credenciales (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  concesion_id       uuid NOT NULL UNIQUE,         -- id opaco; será el "sub" del token
  producto_slug      text NOT NULL,                -- será el "aud" del token
  hash_token         text NOT NULL UNIQUE,
  hash_pin           text NOT NULL,
  estado             text NOT NULL DEFAULT 'ACTIVA' CHECK (estado IN ('ACTIVA','SUSPENDIDA','REVOCADA')),
  vence              timestamptz,                  -- null = de por vida
  version_sesion     integer NOT NULL DEFAULT 1,
  pin_fallos_seguidos integer NOT NULL DEFAULT 0,
  bloqueado_hasta    timestamptz,
  creado_en          timestamptz NOT NULL DEFAULT now(),
  actualizado_en     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX credenciales_producto ON validacion.credenciales (producto_slug);

CREATE TABLE validacion.claves_firma (
  kid               text PRIMARY KEY,
  algoritmo         text NOT NULL CHECK (algoritmo IN ('EdDSA','ES256')),
  publica           jsonb NOT NULL,                -- JWK pública (sale por el JWKS)
  privada_cifrada   text NOT NULL,                 -- la clave maestra vive fuera de la BD
  estado            text NOT NULL DEFAULT 'ACTIVA' CHECK (estado IN ('ACTIVA','RETIRANDO','RETIRADA')),
  creada_en         timestamptz NOT NULL DEFAULT now()
);
-- Solo puede haber una clave ACTIVA para firmar
CREATE UNIQUE INDEX una_clave_activa ON validacion.claves_firma ((estado)) WHERE estado = 'ACTIVA';

CREATE TABLE validacion.api_keys_producto (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  producto_slug  text NOT NULL,
  hash           text NOT NULL UNIQUE,             -- la clave en claro se muestra una sola vez
  estado         text NOT NULL DEFAULT 'ACTIVA' CHECK (estado IN ('ACTIVA','REVOCADA')),
  ultimo_uso     timestamptz,
  creada_en      timestamptz NOT NULL DEFAULT now()
);

-- Eventos de gestion ya aplicados (idempotencia del receptor)
CREATE TABLE validacion.eventos_aplicados (
  idempotency_key  text PRIMARY KEY,
  tipo             text NOT NULL,
  aplicado_en      timestamptz NOT NULL DEFAULT now()
);
