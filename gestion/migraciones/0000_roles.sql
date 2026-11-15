-- Se ejecuta UNA vez con el usuario dueño de la base (en Neon: el rol propietario).
-- Los roles son NOLOGIN: para cada entorno se crea un usuario con LOGIN que herede de uno de ellos
--   CREATE ROLE gestion_app LOGIN PASSWORD '...' IN ROLE rol_gestion;
--   CREATE ROLE validador_app LOGIN PASSWORD '...' IN ROLE rol_validador;
CREATE ROLE rol_gestion NOLOGIN;
CREATE ROLE rol_validador NOLOGIN;
