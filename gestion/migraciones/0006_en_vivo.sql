-- Actualización en vivo del panel: triggers por sentencia con pg_notify sin datos personales.
CREATE OR REPLACE FUNCTION gestion.notificar_cambio_tema() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('gestion_cambios', TG_ARGV[0]);
  RETURN NULL;
END $$;

DO $$
DECLARE
  par text[];
  pares text[][] := ARRAY[
    ARRAY['productos', 'productos'],
    ARRAY['venta_fichas', 'productos'],
    ARRAY['venta_medios', 'productos'],
    ARRAY['vendedores', 'vendedores'],
    ARRAY['asignaciones', 'asignaciones'],
    ARRAY['concesiones', 'concesiones'],
    ARRAY['venta_pedidos', 'pedidos'],
    ARRAY['venta_items', 'pedidos'],
    ARRAY['venta_comprobantes', 'pedidos'],
    ARRAY['venta_entregas', 'pedidos'],
    ARRAY['venta_movimientos', 'pedidos'],
    ARRAY['venta_reembolsos', 'pedidos'],
    ARRAY['venta_tareas', 'pedidos'],
    ARRAY['conversaciones_canal', 'conversaciones'],
    ARRAY['venta_clientes', 'clientes'],
    ARRAY['venta_config', 'ajustes'],
    ARRAY['venta_politicas', 'ajustes']
  ];
BEGIN
  FOREACH par SLICE 1 IN ARRAY pares LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS cambios_en_vivo ON gestion.%I', par[1]);
    EXECUTE format(
      'CREATE TRIGGER cambios_en_vivo AFTER INSERT OR UPDATE OR DELETE ON gestion.%I FOR EACH STATEMENT EXECUTE FUNCTION gestion.notificar_cambio_tema(%L)',
      par[1], par[2]
    );
  END LOOP;
END $$;
