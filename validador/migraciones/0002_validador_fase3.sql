-- Fase 3: lo que el validador necesita para trabajar SOLO con su esquema (sin leer gestion).
-- Se ejecuta después de 0001_validacion.sql y ANTES de 9999_grants.sql.

-- El evento credencial.emitida trae el TTL del token y la URL del producto: se guardan por credencial.
ALTER TABLE validacion.credenciales ADD COLUMN ttl_token_segundos integer NOT NULL DEFAULT 900
  CHECK (ttl_token_segundos BETWEEN 60 AND 86400);
ALTER TABLE validacion.credenciales ADD COLUMN producto_origen text NOT NULL DEFAULT '';

-- Rotación de claves: una clave RETIRANDO sigue en el JWKS hasta que venza el último token que firmó.
ALTER TABLE validacion.claves_firma ADD COLUMN retirando_desde timestamptz;

-- Confirmación a gestion (ACTIVANDO -> ACTIVA): si falla, el evento se reintenta desde el outbox de gestion.
ALTER TABLE validacion.eventos_aplicados ADD COLUMN confirmado_en timestamptz;
