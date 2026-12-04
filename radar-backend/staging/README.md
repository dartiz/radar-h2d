# RADAR H2D — Staging seguro para BCP

**Solo staging. No emitir QR automáticos, ni confirmar pagos reales.**
Los cobros BCP reales y los borradores de producción quedan desactivados.

## 1. Dependencia de esquema

El repositorio versiona las migraciones 000 a 009 (orden: 000, 001,
002, 002b, 003, 004, 005, 006, 007, 008, 009). El esquema original de
registros_gps, importaciones y organizaciones es anterior a estas
migraciones: para una instalación nueva se necesita el esquema base
SIN datos. En una instancia Supabase local vacía, cargar primero `esquema_base.sql` con el propietario SQL. Verificar que existe `auth.users` y que `pg_cron` está disponible. Aplicar cada archivo de `migrations/` en el orden indicado, con `psql -X -v ON_ERROR_STOP=1 -f <archivo>` sobre la misma base local. Luego ejecutar el seed y asignar los roles como se indica abajo. No intentar
aplicar 001 sobre una base vacía sin registros_gps.

Una rama/proyecto Supabase puede tener coste. Se requiere autorización
del propietario y no debe utilizarse ningún proyecto desconocido o
producción para sembrar datos. Si la rama ya copió 000–007, verificar
el historial antes de reaplicarlas. Ejecutar 008 solamente si no está
instalada. Aplicar 009 después de 008 si está pendiente.

## 2. Configuración BCP

La migración 008 añade campos a radar.bcp_configuracion:
- organizacion_id: FK al catálogo, sin suponer ID=3
- monto_maximo_bs: límite editable, 100000 Bs de valor inicial
- periodos_habilitados: lista editable entre 2025 y 2028

El sistema identifica RADAR GPS por su NOMBRE en la base existente.
En staging sin organizaciones el campo queda NULL (bloqueo seguro)
hasta ejecutar el seed. El backend consulta periodos desde SQL y Vue
los muestra dinámicamente. Para usar 2029 u otros años posteriores,
primero hay que ampliar/normalizar los estados anuales del esquema.

## 3. Sembrar datos ficticios, NUNCA copiar producción

Solo en staging vacío, desde la raíz del repositorio, con el
usuario de migraciones del entorno STAGING:

    psql "$env:STAGING_MIGRATION_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f "radar-backend/staging/seed_bcp_ficticio.sql"

Si encuentra datos, cuarentena, órdenes u organizaciones, el seed
cancela la ejecución. Crea organizaciones con IDs 10/20/30,
candidatos Bs 350/290, casos FREMAR Bs 20/22,50, Pedidos Ya,
monto fuera de límite, año deshabilitado y 224 casos sintéticos
pendientes en cuarentena. Sin copiar nombres, documentos ni IMEI reales.

## 4. Cuentas de staging

Crear y confirmar cuentas EXCLUSIVAMENTE en el Supabase Auth de staging
con correos de prueba:
- admin-staging@radar.example
- cobrador-staging@radar.example
- lector-staging@radar.example

Estos son nombres de ejemplo: el administrador de pruebas puede sustituirlos
por cuentas válidas de staging en el script de asignación. Jamás subir
claves o contraseñas a GitHub.

    psql "$env:STAGING_MIGRATION_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f "radar-backend/staging/asignar_roles_staging.sql"

## 5. Pruebas

Con el administrador SQL de STAGING:

    psql "$env:STAGING_MIGRATION_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f "radar-backend/verificaciones/verificar_bcp.sql"
    psql "$env:STAGING_MIGRATION_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f "radar-backend/verificaciones/test_bcp_roles_staging.sql"
    psql "$env:STAGING_MIGRATION_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f "radar-backend/verificaciones/test_bcp_config_staging.sql"

La prueba adicional confirma que cambiar organización, año y límite modifica los candidatos, pero FREMAR sigue siempre excluida de los QR.

La prueba de roles ensaya admin, cobrador, lector, sin rol y cuenta
deshabilitada. Genera un borrador y cambia temporalmente el rol lector,
pero revierte todo con ROLLBACK; NO registra una confirmación bancaria.

La RLS efectiva debe probarse conectando como el MISMO usuario SQL del
backend (radar_app), NO como postgres. Configurar una URL separada de
staging STAGING_APP_DATABASE_URL y obtener los UUID de las tres cuentas
Auth de staging. Luego ejecutar:

    psql "$env:STAGING_APP_DATABASE_URL" -X -v ON_ERROR_STOP=1 -v admin_id="UUID_ADMIN" -v cobrador_id="UUID_COBRADOR" -v lector_id="UUID_LECTOR" -f "radar-backend/verificaciones/test_bcp_rls_radar_app.sql"

La prueba debe mostrar 224 casos ficticios en cuarentena y 2 candidatos
para admin y cobrador, y 0 para lector/sin rol.

En el código (desde cada carpeta):

    npm.cmd ci
    npm.cmd test
    npm.cmd run lint:check
    npm.cmd run build

npm test aplica al backend; lint:check y build al frontend.

La prueba de integración de renovación usa RUN_DB_TESTS=1, DB_TEST_USER_ID y DB_TEST_USER_EMAIL con la cuenta admin o cobrador de staging. Ejecutarla únicamente con datos ficticios y la conexión local de adar_app.

## 6. Borradores, no pagos reales

En el ARCHIVO .env DEL BACKEND únicamente, mantener:

    BCP_BORRADORES_HABILITADOS=false

El propietario de la instalación define la organización, el límite y los períodos en SQL. Los Bs 100.000 y 2026/2027 son valores iniciales de 008. Antes de habilitar borradores por API, el operador del backend debe fijar BCP_CONFIGURACION_CONFIRMADA con el formato organización:monto:años, por ejemplo 30:5000:2026,2027 para el seed. Usar el monto sin separadores de miles ni ceros decimales finales. Si cambian los valores en SQL, la API vuelve a bloquear los borradores hasta revisar y actualizar esa confirmación.

Con false, la API rechaza POST /api/pagos/borradores sin consultar
la base. Con true, solo después de pasar todas las pruebas y SOLO en
staging, la API permite generar el estado BORRADOR por el importe
del contrato: nunca PAGADO. No se integra ni verifica automáticamente
BCP. La confirmación manual de la demo Bs 1 es un flujo AISLADO.

## 7. Pendientes obligatorios de publicación

- Rotar credenciales antiguas de radar_app y del usuario migraciones,
  coordinando el cambio con todas las PCs y servidores.
- No exponer DATABASE_URL ni secretos en el navegador ni en el repositorio.
- Auditar la confianza en request.jwt.claims: un atacante con la
  contraseña radar_app podría suplantar identidades configurando
  sus propias claims en PostgreSQL. Exigir validación de autenticación
  real del lado servidor y restringir acceso a la DB.
- Confirmar HTTPS, CORS, logs, hosting y pruebas desde la URL pública.
- Integración bancaria verdadera pendiente de contrato/API BCP.

**NO marcar staging como probado hasta ejecutar los scripts en ese
entorno independiente y registrar los resultados.**
