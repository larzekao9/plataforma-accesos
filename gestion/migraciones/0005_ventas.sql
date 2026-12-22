-- Módulo de ventas por WhatsApp (productos digitales). Todo aditivo en el esquema gestion.

CREATE SEQUENCE gestion.venta_pedidos_seq;

CREATE TABLE gestion.venta_fichas (
  producto_id     uuid PRIMARY KEY REFERENCES gestion.productos(id),
  precio_centavos integer NOT NULL CHECK (precio_centavos > 0),
  descripcion     text NOT NULL DEFAULT '',
  demo_url        text,
  publicado       boolean NOT NULL DEFAULT false,
  orden           integer NOT NULL DEFAULT 0,
  max_por_pedido  integer NOT NULL DEFAULT 20 CHECK (max_por_pedido > 0 AND max_por_pedido <= 50)
);

CREATE TABLE gestion.venta_medios (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  producto_id    uuid NOT NULL REFERENCES gestion.productos(id),
  tipo           text NOT NULL CHECK (tipo IN ('imagen','video')),
  mime           text NOT NULL,
  clave_archivo  text NOT NULL,
  bytes          integer NOT NULL CHECK (bytes > 0),
  texto          text,
  orden          integer NOT NULL DEFAULT 0
);
CREATE INDEX venta_medios_producto ON gestion.venta_medios (producto_id, orden);

CREATE TABLE gestion.venta_config (
  id               integer PRIMARY KEY CHECK (id = 1),
  nombre           text NOT NULL DEFAULT '',
  rubro            text NOT NULL DEFAULT '',
  descripcion      text NOT NULL DEFAULT '',
  horario          jsonb,
  ciudad           text NOT NULL DEFAULT '',
  sitio_web        text NOT NULL DEFAULT '',
  qr_titular       text NOT NULL DEFAULT '',
  qr_cuenta        text NOT NULL DEFAULT '',
  qr_banco         text NOT NULL DEFAULT '',
  qr_clave         text,
  qr_mime          text,
  qr_vigente_hasta text,
  trato            text NOT NULL DEFAULT 'usted' CHECK (trato IN ('usted','tu')),
  actualizado_en   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE gestion.venta_politicas (
  id      bigserial PRIMARY KEY,
  titulo  text NOT NULL,
  texto   text NOT NULL,
  estado  text NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador','publicada')),
  orden   integer NOT NULL DEFAULT 0
);

CREATE TABLE gestion.venta_clientes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  canal_indice    text NOT NULL UNIQUE,
  canal_cifrado   text NOT NULL,
  nombre_cifrado  text,
  creado_en       timestamptz NOT NULL DEFAULT now(),
  ultimo_en       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE gestion.venta_pedidos (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo         text NOT NULL UNIQUE,
  cliente_id     uuid NOT NULL REFERENCES gestion.venta_clientes(id),
  pedido_estado  text NOT NULL DEFAULT 'creado'
                 CHECK (pedido_estado IN ('creado','confirmado','completado','cancelado')),
  pago_estado    text NOT NULL DEFAULT 'pendiente'
                 CHECK (pago_estado IN ('pendiente','por_validar','pagado','rechazado','reembolsado')),
  total_centavos integer NOT NULL CHECK (total_centavos > 0),
  creado_en      timestamptz NOT NULL DEFAULT now(),
  pagado_en      timestamptz,
  cancelado_en   timestamptz
);
CREATE INDEX venta_pedidos_cliente ON gestion.venta_pedidos (cliente_id, creado_en);
CREATE INDEX venta_pedidos_pago ON gestion.venta_pedidos (pago_estado);

CREATE TABLE gestion.venta_items (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pedido_id       uuid NOT NULL REFERENCES gestion.venta_pedidos(id),
  producto_id     uuid NOT NULL REFERENCES gestion.productos(id),
  nombre          text NOT NULL,
  cantidad        integer NOT NULL CHECK (cantidad > 0),
  precio_centavos integer NOT NULL CHECK (precio_centavos > 0)
);
CREATE UNIQUE INDEX venta_items_pedido_producto ON gestion.venta_items (pedido_id, producto_id);

CREATE TABLE gestion.venta_comprobantes (
  id             bigserial PRIMARY KEY,
  pedido_id      uuid NOT NULL REFERENCES gestion.venta_pedidos(id),
  clave_archivo  text NOT NULL,
  mime           text NOT NULL,
  sha256         text NOT NULL,
  estado         text NOT NULL DEFAULT 'por_validar'
                 CHECK (estado IN ('por_validar','aprobado','rechazado')),
  datos_leidos   jsonb,
  nro_operacion  text,
  alertas        jsonb NOT NULL DEFAULT '[]'::jsonb,
  revisado_por   text,
  revisado_en    timestamptz,
  motivo         text,
  creado_en      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX venta_comprobantes_op_aprobada ON gestion.venta_comprobantes (nro_operacion)
  WHERE estado = 'aprobado' AND nro_operacion IS NOT NULL;
CREATE UNIQUE INDEX venta_comprobantes_pedido_pendiente ON gestion.venta_comprobantes (pedido_id)
  WHERE estado = 'por_validar';

CREATE TABLE gestion.venta_entregas (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pedido_id           uuid NOT NULL REFERENCES gestion.venta_pedidos(id),
  item_id             uuid NOT NULL REFERENCES gestion.venta_items(id),
  unidad              integer NOT NULL CHECK (unidad > 0),
  concesion_id        uuid NOT NULL REFERENCES gestion.concesiones(id),
  secreto_cifrado     text,
  estado              text NOT NULL DEFAULT 'lista'
                      CHECK (estado IN ('lista','enviada','recibida','anulada')),
  mensaje_externo_id  text,
  enviada_en          timestamptz,
  recibida_en         timestamptz,
  creado_en           timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX venta_entregas_unidad_viva ON gestion.venta_entregas (item_id, unidad)
  WHERE estado <> 'anulada';
CREATE INDEX venta_entregas_pedido ON gestion.venta_entregas (pedido_id);

CREATE TABLE gestion.venta_movimientos (
  id             bigserial PRIMARY KEY,
  tipo           text NOT NULL CHECK (tipo IN ('venta','reembolso')),
  pedido_id      uuid NOT NULL REFERENCES gestion.venta_pedidos(id),
  monto_centavos integer NOT NULL CHECK (monto_centavos <> 0),
  metodo         text NOT NULL DEFAULT 'qr',
  registrado_por text NOT NULL,
  nota           text,
  en             timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX venta_movimientos_venta_unica ON gestion.venta_movimientos (pedido_id)
  WHERE tipo = 'venta';
CREATE TRIGGER venta_movimientos_sin_cambios BEFORE UPDATE OR DELETE ON gestion.venta_movimientos
  FOR EACH ROW EXECUTE FUNCTION gestion.auditoria_solo_agregar();

CREATE TABLE gestion.venta_reembolsos (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pedido_id      uuid NOT NULL REFERENCES gestion.venta_pedidos(id),
  motivo         text NOT NULL,
  estado         text NOT NULL DEFAULT 'solicitado'
                 CHECK (estado IN ('solicitado','aprobado','rechazado')),
  monto_centavos integer,
  resuelto_por   text,
  resuelto_en    timestamptz,
  nota           text,
  creado_en      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX venta_reembolsos_solicitado_unico ON gestion.venta_reembolsos (pedido_id)
  WHERE estado = 'solicitado';

CREATE TABLE gestion.venta_reembolso_entregas (
  reembolso_id uuid NOT NULL REFERENCES gestion.venta_reembolsos(id),
  entrega_id   uuid NOT NULL REFERENCES gestion.venta_entregas(id),
  PRIMARY KEY (reembolso_id, entrega_id)
);

CREATE TABLE gestion.venta_tareas (
  id           bigserial PRIMARY KEY,
  cliente_id   uuid NOT NULL REFERENCES gestion.venta_clientes(id),
  pedido_id    uuid REFERENCES gestion.venta_pedidos(id),
  resumen      text NOT NULL,
  estado       text NOT NULL DEFAULT 'abierto' CHECK (estado IN ('abierto','atendido')),
  atendido_por text,
  creado_en    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE gestion.conversaciones_canal (
  conversacion_id text PRIMARY KEY,
  cliente_id      uuid NOT NULL REFERENCES gestion.venta_clientes(id),
  estado          text NOT NULL DEFAULT 'agente'
                  CHECK (estado IN ('agente','pide_persona','tomada')),
  tomada_por      text,
  ultimo_autor    text NOT NULL DEFAULT 'cliente',
  vista_previa    text NOT NULL DEFAULT '',
  ultimo_en       timestamptz NOT NULL DEFAULT now(),
  sin_leer        integer NOT NULL DEFAULT 0,
  motivo          text
);

CREATE TABLE gestion.avisos_agente (
  id               text PRIMARY KEY,
  tipo             text NOT NULL,
  pedido_codigo    text,
  cliente_id       uuid REFERENCES gestion.venta_clientes(id),
  datos            jsonb NOT NULL DEFAULT '{}'::jsonb,
  estado           text NOT NULL DEFAULT 'pendiente'
                   CHECK (estado IN ('pendiente','entregado','fallido')),
  intentos         integer NOT NULL DEFAULT 0,
  proximo_intento  timestamptz NOT NULL DEFAULT now(),
  ultimo_error     text,
  creado_en        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX avisos_agente_pendientes ON gestion.avisos_agente (proximo_intento)
  WHERE estado = 'pendiente';

CREATE TABLE gestion.idempotencia_agente (
  clave       text PRIMARY KEY,
  operacion   text NOT NULL,
  hash_cuerpo text NOT NULL,
  estado      text NOT NULL CHECK (estado IN ('en_curso','hecho')),
  http        integer,
  respuesta   jsonb,
  creado_en   timestamptz NOT NULL DEFAULT now()
);
