-- Contadores compartidos por todas las instancias del validador.
-- La clave es un HMAC de (regla + IP), nunca la IP en claro.
CREATE TABLE validacion.limites_ritmo (
  clave_hash     text PRIMARY KEY,
  ventana_inicio timestamptz NOT NULL,
  contador       integer NOT NULL CHECK (contador >= 1),
  expira_en      timestamptz NOT NULL
);
CREATE INDEX limites_ritmo_expira ON validacion.limites_ritmo (expira_en);

GRANT SELECT, INSERT, UPDATE, DELETE ON validacion.limites_ritmo TO rol_validador;
