# Limitador distribuido (Ubuntu, múltiples instancias)

## Decisión

El limitador usa PostgreSQL, que ya es una dependencia de ambos servicios. No introduce Redis ni estado local por instancia.

- `gestion` guarda sus contadores en `gestion.limites_ritmo`.
- `validador` guarda sus contadores en `validacion.limites_ritmo`.
- Todas las instancias de un servicio deben apuntar al mismo PostgreSQL y esquema de ese servicio.
- Las dos tablas son independientes; los contadores de gestion no consumen el presupuesto del validador.
- Las claves persistidas son HMAC-SHA-256 de la regla y la IP. No se guarda la IP en claro. Se usa `PIN_HMAC_SECRETO` con separación de dominio.

## Semántica

El contador se incrementa mediante un único `INSERT ... ON CONFLICT DO UPDATE`. PostgreSQL serializa las actualizaciones concurrentes de la misma clave, de modo que dos instancias no pueden aceptar ambas una petición usando una lectura previa obsoleta.

La ventana es fija y empieza con la primera petición. El reloj de PostgreSQL (`statement_timestamp()`) es la referencia común entre instancias.

- Dentro del límite: la petición continúa.
- Superado el límite: HTTP 429 (`demasiadas_peticiones`).
- No se puede consultar o actualizar PostgreSQL: HTTP 503 (`no_disponible`). No hay fallback en memoria: es **fail-closed**.
- Las filas caducadas se eliminan oportunistamente en lotes de hasta 100 por consulta; hay un índice sobre `expira_en`.

En `POST /v1/entrar` se aplican dos límites: el límite general de API sobre la IP de origen y el límite del portal sobre la IP del cliente enviada por el producto. El primero evita que el cliente eluda todo el control cambiando el campo `ip` del cuerpo.

## Migraciones

Aplicar como propietario, en el orden habitual del proyecto:

1. `gestion/migraciones/0004_limites_ritmo.sql`
2. `validador/migraciones/0003_limites_ritmo.sql`
3. Reaplicar `gestion/migraciones/9999_grants.sql` si se ejecuta el despliegue con la secuencia histórica del repositorio.

Las migraciones están incorporadas en `herramientas/migraciones.ts`, `scripts/db-local.mjs` y `scripts/verificar-sql.mjs`.

No se añaden variables de entorno: cada servicio usa su `PIN_HMAC_SECRETO` existente. Mantener el mismo valor en todas las instancias de un mismo servicio (y, conforme al contrato actual, el mismo valor en gestion y validador).

## Proxy inverso en Ubuntu

El limitador depende de que la IP de origen no sea falsificable. Si Nginx es el primer punto de entrada público, debe sobrescribir las cabeceras; no usar `$proxy_add_x_forwarded_for` porque conserva valores enviados por el cliente:

```nginx
location / {
    proxy_pass http://127.0.0.1:3100;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

Ajustar el puerto y el bloque de servidor para cada servicio. Si hay un balanceador de carga delante de Nginx, configurar primero una lista explícita de proxies de confianza y recuperar la IP real solo desde esos proxies. No exponer directamente los puertos Node a Internet.

## Verificación

En el repositorio:

- `pnpm run typecheck`
- `pnpm run lint`
- `pnpm test`
- `pnpm run verificar:sql`

La prueba `pruebas/limitador-distribuido.test.ts` crea dos limitadores independientes sobre la misma base y verifica que comparten el contador, que la IP no se almacena en claro, que se purgan filas caducadas y que un fallo de persistencia se convierte en error fail-closed.

Antes de producción, ejecutar una prueba de carga desde dos o más instancias reales contra el mismo PostgreSQL y simular la caída de la conexión: el resultado esperado durante la caída es 503, nunca una aceptación local.
