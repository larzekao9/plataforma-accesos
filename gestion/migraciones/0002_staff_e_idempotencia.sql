-- Fase 2: cuentas de administrador, límite de intentos de login, idempotencia de emisión y orden del outbox.
-- Se ejecuta después de 0001_gestion.sql y ANTES de 9999_grants.sql.

CREATE TABLE gestion.administradores (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario     text NOT NULL UNIQUE,
  nombre      text NOT NULL,
  hash_clave  text NOT NULL,                       -- scrypt
  estado      text NOT NULL DEFAULT 'ACTIVO' CHECK (estado IN ('ACTIVO','SUSPENDIDO')),
  creado_en   timestamptz NOT NULL DEFAULT now()
);

-- Bloqueo progresivo del login del personal (por usuario; el límite por IP vive en la capa web).
CREATE TABLE gestion.intentos_login (
  usuario          text PRIMARY KEY,
  fallos_seguidos  integer NOT NULL DEFAULT 0 CHECK (fallos_seguidos >= 0),
  bloqueado_hasta  timestamptz,
  actualizado_en   timestamptz NOT NULL DEFAULT now()
);

-- Quien reintenta una emisión con la misma clave no gasta cupo dos veces.
ALTER TABLE gestion.concesiones ADD COLUMN clave_idempotencia text;
CREATE UNIQUE INDEX concesiones_idempotencia ON gestion.concesiones (emitida_por, clave_idempotencia)
  WHERE clave_idempotencia IS NOT NULL;

-- Los eventos de una misma concesión se entregan en orden: el worker necesita saber a cuál pertenecen.
ALTER TABLE gestion.outbox ADD COLUMN concesion_id uuid;
ALTER TABLE gestion.outbox ADD COLUMN ultimo_error text;   -- solo código/estado HTTP, nunca cuerpos
CREATE INDEX outbox_concesion ON gestion.outbox (concesion_id);
