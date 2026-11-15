-- Esquema "gestion": dueño = servicio gestion. El validador NO tiene acceso.
CREATE SCHEMA IF NOT EXISTS gestion;

CREATE TABLE gestion.productos (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                text NOT NULL UNIQUE,
  nombre              text NOT NULL,
  tipo                text NOT NULL CHECK (tipo IN ('curso','html','externo')),
  modo_validacion     text NOT NULL CHECK (modo_validacion IN ('jwt','api','proxy')),
  origen              text NOT NULL,
  vigencia_tipo       text NOT NULL DEFAULT 'vitalicia' CHECK (vigencia_tipo IN ('vitalicia','dias')),
  vigencia_dias       integer,
  ttl_token_segundos  integer NOT NULL DEFAULT 900 CHECK (ttl_token_segundos BETWEEN 60 AND 86400),
  estado              text NOT NULL DEFAULT 'ACTIVO' CHECK (estado IN ('ACTIVO','PAUSADO','ARCHIVADO')),
  creado_en           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vigencia_coherente CHECK (
    (vigencia_tipo = 'vitalicia' AND vigencia_dias IS NULL) OR
    (vigencia_tipo = 'dias' AND vigencia_dias IS NOT NULL AND vigencia_dias > 0)
  )
);

CREATE TABLE gestion.vendedores (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario     text NOT NULL UNIQUE,
  nombre      text NOT NULL,
  hash_clave  text NOT NULL,                       -- scrypt
  estado      text NOT NULL DEFAULT 'ACTIVO' CHECK (estado IN ('ACTIVO','SUSPENDIDO')),
  creado_en   timestamptz NOT NULL DEFAULT now()
);

-- El permiso que el administrador da a un vendedor sobre un producto, con cupo.
CREATE TABLE gestion.asignaciones (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  producto_id    uuid NOT NULL REFERENCES gestion.productos(id),
  vendedor_id    uuid NOT NULL REFERENCES gestion.vendedores(id),
  cupo_total     integer NOT NULL CHECK (cupo_total >= 0),
  cupo_usado     integer NOT NULL DEFAULT 0 CHECK (cupo_usado >= 0),
  vence          timestamptz,                      -- null = sin vencimiento
  estado         text NOT NULL DEFAULT 'ACTIVA' CHECK (estado IN ('ACTIVA','SUSPENDIDA','RETIRADA')),
  otorgada_por   text NOT NULL,
  motivo         text,
  creado_en      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cupo_no_excedido CHECK (cupo_usado <= cupo_total)
);
-- Una sola asignación viva por (producto, vendedor)
CREATE UNIQUE INDEX asignacion_viva_unica ON gestion.asignaciones (producto_id, vendedor_id)
  WHERE estado <> 'RETIRADA';

CREATE TABLE gestion.concesiones (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asignacion_id    uuid NOT NULL REFERENCES gestion.asignaciones(id),
  producto_id      uuid NOT NULL REFERENCES gestion.productos(id),
  titular_cifrado  text,                           -- datos personales cifrados (AES-GCM)
  titular_indice   text,                           -- índice ciego para agrupar sin descifrar
  estado           text NOT NULL DEFAULT 'ACTIVANDO'
                   CHECK (estado IN ('ACTIVANDO','ACTIVA','SUSPENDIDA','VENCIDA','REVOCADA')),
  vence            timestamptz,                    -- null = de por vida
  emitida_por      text NOT NULL,
  creado_en        timestamptz NOT NULL DEFAULT now(),
  actualizado_en   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX concesiones_producto_estado ON gestion.concesiones (producto_id, estado);
CREATE INDEX concesiones_titular ON gestion.concesiones (titular_indice);

-- Registro de todo (quién dio qué permiso, quién emitió, quién suspendió). Solo se agrega.
CREATE TABLE gestion.auditoria (
  id           bigserial PRIMARY KEY,
  actor_id     text NOT NULL,
  actor_rol    text NOT NULL,
  accion       text NOT NULL,
  objeto_tipo  text NOT NULL,
  objeto_id    text NOT NULL,
  antes        jsonb,
  despues      jsonb,
  hash_prev    text NOT NULL,                      -- hash de la fila anterior (cadena)
  hash         text NOT NULL,
  en           timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION gestion.auditoria_solo_agregar() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'auditoria es de solo agregar (% no permitido)', TG_OP;
END $$;
CREATE TRIGGER auditoria_sin_cambios BEFORE UPDATE OR DELETE ON gestion.auditoria
  FOR EACH ROW EXECUTE FUNCTION gestion.auditoria_solo_agregar();

-- Eventos hacia el validador (patrón outbox). La clave de idempotencia evita duplicados.
CREATE TABLE gestion.outbox (
  id               bigserial PRIMARY KEY,
  tipo             text NOT NULL,                  -- p. ej. credencial.emitida, concesion.suspendida
  carga            jsonb NOT NULL,
  idempotency_key  text NOT NULL UNIQUE,
  creado_en        timestamptz NOT NULL DEFAULT now(),
  entregado_en     timestamptz,
  intentos         integer NOT NULL DEFAULT 0,
  proximo_intento  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX outbox_pendientes ON gestion.outbox (proximo_intento) WHERE entregado_en IS NULL;

/* Emisión atómica (la consulta que usará la capa de datos, dentro de una transacción):
   UPDATE gestion.asignaciones
      SET cupo_usado = cupo_usado + 1
    WHERE id = $1 AND estado = 'ACTIVA' AND (vence IS NULL OR vence > now())
      AND cupo_usado < cupo_total
   RETURNING *;          -- 0 filas = no se puede emitir (cupo agotado, suspendida o vencida)
*/
