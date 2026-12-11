-- Contadores compartidos por todas las instancias de gestion.
-- La clave es un HMAC de (regla + IP), nunca la IP en claro.
CREATE TABLE gestion.limites_ritmo (
  clave_hash     text PRIMARY KEY,
  ventana_inicio timestamptz NOT NULL,
  contador       integer NOT NULL CHECK (contador >= 1),
  expira_en      timestamptz NOT NULL
);
CREATE INDEX limites_ritmo_expira ON gestion.limites_ritmo (expira_en);

GRANT SELECT, INSERT, UPDATE, DELETE ON gestion.limites_ritmo TO rol_gestion;
