-- Se ejecuta DESPUÉS de las migraciones de ambos esquemas.
REVOKE ALL ON SCHEMA gestion, validacion FROM PUBLIC;

GRANT USAGE ON SCHEMA gestion TO rol_gestion;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA gestion TO rol_gestion;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA gestion TO rol_gestion;
-- auditoria: gestion solo agrega y lee (además del trigger)
REVOKE UPDATE, DELETE ON gestion.auditoria FROM rol_gestion;

GRANT USAGE ON SCHEMA validacion TO rol_validador;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA validacion TO rol_validador;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA validacion TO rol_validador;
