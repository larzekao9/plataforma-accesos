-- Fase 8: dónde se pide el PIN. 'portal' = la pantalla de la plataforma (el enlace apunta al validador);
-- 'producto' = la pantalla del propio producto (el enlace apunta a la URL base del producto; el validador sigue verificando el PIN).
-- Se ejecuta después de 0002 y ANTES de 9999_grants.sql.
ALTER TABLE gestion.productos ADD COLUMN pin_en text NOT NULL DEFAULT 'portal' CHECK (pin_en IN ('portal','producto'));
ALTER TABLE gestion.productos ADD COLUMN url_enlace text;   -- base del enlace cuando pin_en = 'producto' (p. ej. https://micurso.com/acceso)
ALTER TABLE gestion.productos ADD CONSTRAINT enlace_coherente CHECK (pin_en = 'portal' OR url_enlace IS NOT NULL);
