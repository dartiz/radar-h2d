-- RADAR HD2: primera versión PostgreSQL 14+
-- No representa automáticamente estados históricos como pagos confirmados.
BEGIN;
CREATE SCHEMA IF NOT EXISTS radar;
CREATE TABLE IF NOT EXISTS radar.organizaciones (
 id smallint PRIMARY KEY, nombre text NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS radar.importaciones (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 organizacion_id smallint NOT NULL REFERENCES radar.organizaciones(id),
 archivo text NOT NULL, sha256 text NOT NULL, fecha_importacion timestamptz NOT NULL DEFAULT now(),
 filas_leidas integer NOT NULL DEFAULT 0, filas_importadas integer NOT NULL DEFAULT 0,
 UNIQUE (organizacion_id,sha256)
);
CREATE TABLE IF NOT EXISTS radar.registros_gps (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 importacion_id bigint NOT NULL REFERENCES radar.importaciones(id) ON DELETE CASCADE,
 organizacion_id smallint NOT NULL REFERENCES radar.organizaciones(id),
 fila_excel integer NOT NULL,
 imei text, sim text, operador text, nombre_cliente text, documento_cliente text,
 telefono_1 text, telefono_2 text, modelo_gps text, tipo_vehiculo text,
 modelo_vehiculo text, placa text, chasis text, motor text, sucursal text,
 comercial text, estado_gps text, estado_credito text, notas text,
 estado_renovacion_2025 text, estado_renovacion_2026 text, estado_renovacion_2027 text,
 estado_renovacion_2028 text, fecha_entrega date, fecha_activacion date,
 fecha_inicio_contrato date, fecha_fin_contrato date, importe_contrato numeric(14,2),
 importe_contrato_original text, mes_registro text, facturado text,
 datos_originales jsonb NOT NULL,
 UNIQUE(importacion_id,fila_excel)
);
CREATE INDEX IF NOT EXISTS ix_registros_imei ON radar.registros_gps(imei);
CREATE INDEX IF NOT EXISTS ix_registros_organizacion ON radar.registros_gps(organizacion_id);
CREATE INDEX IF NOT EXISTS ix_registros_documento ON radar.registros_gps(documento_cliente);
CREATE INDEX IF NOT EXISTS ix_registros_sim ON radar.registros_gps(sim);
CREATE TABLE IF NOT EXISTS radar.historial_mensual (
 registro_id bigint NOT NULL REFERENCES radar.registros_gps(id) ON DELETE CASCADE,
 etiqueta_mes text NOT NULL, posicion_columna integer NOT NULL,
 valor_original text NOT NULL,
 PRIMARY KEY(registro_id,posicion_columna)
);
CREATE INDEX IF NOT EXISTS ix_historial_mes ON radar.historial_mensual(etiqueta_mes);
-- Vistas: conteos y auditoría sin eliminar duplicados
CREATE OR REPLACE VIEW radar.v_resumen AS
SELECT o.nombre AS empresa, count(r.id) AS filas_registradas,
count(r.imei) FILTER (WHERE r.imei IS NOT NULL) AS filas_con_imei,
count(DISTINCT r.imei) FILTER (WHERE r.imei IS NOT NULL) AS imeis_distintos,
count(*) FILTER (WHERE r.imei IS NULL) AS filas_sin_imei
FROM radar.organizaciones o LEFT JOIN radar.registros_gps r ON r.organizacion_id=o.id
GROUP BY o.nombre;
CREATE OR REPLACE VIEW radar.v_imei_duplicados AS
SELECT o.nombre AS empresa, r.imei, count(*) AS apariciones,
array_agg(r.id ORDER BY r.id) AS ids_registro,
array_agg(r.fila_excel ORDER BY r.id) AS filas_excel
FROM radar.registros_gps r JOIN radar.organizaciones o ON o.id=r.organizacion_id
WHERE r.imei IS NOT NULL
GROUP BY o.nombre,r.imei HAVING count(*)>1;
CREATE OR REPLACE VIEW radar.v_equipos_unicos AS
SELECT DISTINCT ON (imei) imei,sim,operador,organizacion_id,nombre_cliente,
 estado_gps,estado_credito,fecha_activacion, id AS registro_referencia
FROM radar.registros_gps WHERE imei IS NOT NULL
ORDER BY imei, (fecha_activacion IS NOT NULL) DESC, fecha_activacion DESC NULLS LAST, id DESC;
-- Tablas vacías preparadas para registrar futuras cobranzas confirmadas, NO se completan desde estados históricos
CREATE TABLE IF NOT EXISTS radar.solicitudes_cobro (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 registro_id bigint REFERENCES radar.registros_gps(id),
 concepto text NOT NULL, monto_bs numeric(14,2) NOT NULL CHECK(monto_bs>=0),
 moneda char(3) NOT NULL DEFAULT 'BOB', estado text NOT NULL DEFAULT 'pendiente',
 referencia_externa text UNIQUE, creado_en timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS radar.pagos_confirmados (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 solicitud_id bigint NOT NULL REFERENCES radar.solicitudes_cobro(id),
 transaccion_externa text UNIQUE NOT NULL, monto_bs numeric(14,2) NOT NULL CHECK(monto_bs>=0),
 fecha_confirmacion timestamptz NOT NULL, proveedor text NOT NULL
);
COMMIT;
