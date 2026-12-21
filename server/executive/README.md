# Executive 1A · correcciones a la auditoría

La auditoría corresponde a 8d4dbd46f46947fdf62f48f9613bdfecfb1b8577 (#394).
Base de trabajo verificada en main por git ls-remote y HEAD local
af000ac7cc3c45fcc78e81ca4c5c2f482a15e826 (#395). Se conserva el seguimiento
exclusivo de Xenia. Los estados publicados por componente son información
del propietario. No se verificaron instalaciones.

Los bloqueantes de 1A son aislamiento, preparación explícita, identidad,
denegación predeterminada, conservación de revocaciones y recuperación mínima.
script/xenia-pms-schema.mjs exporta shared/schema.ts. El DDL opcional debe
quedar fuera de ese contrato. server/backupSql.ts lee filas de public en memoria
y exporta datos. Hace falta recrear estructuras compatibles y verificar permisos,
restricciones y protección, además del contenido. Esta prueba no acredita escala.
2–4 jornadas corresponden sólo a una hipótesis para 1A. Espacio, retención, RAM,
latencia y duración siguen sin medirse.

## Riesgo histórico que continúa mientras se posterga cada entrega

| Entrega futura | Evidencia y riesgo | Dependencia |
|---|---|---|
| Primera captura automática | server/revenue/metrics.ts conserva totales sin composición completa. Cada corte omitido pierde el estado futuro observado | Identidad, cobertura y recuperación |
| H1 capacidad y Living | server/reports/lodging.ts usa inventario actual. Se pueden perder denominadores anteriores | Vigencias de uso confirmadas por hotel |
| H2 recetas | updateRecipeIngredient y deleteRecipeIngredient en server/db-storage.ts permiten cambiar composición. Márgenes anteriores inciertos | Versiones, equivalencias y costo aplicado |
| H3 demanda | server/commercialFollowupSql.ts ofrece oportunidades, actividades, outcome, result_id y next_on en Xenia. No garantiza precio, inventario al responder ni cobertura de consultas | Reutilizar vínculos y resultados autorizados sin duplicar seguimiento, validar oferta y conversión |
| H4 desayuno | saveBreakfastDay y deleteBreakfastEntry en server/breakfastControl.ts permiten sustituir costos y cantidades | Revisiones, elegibles y cierre |
| H5 cambios y liquidaciones | reservationChangelog descriptivo. getReportByChannel en server/db-storage.ts aplica Booking 15%, Airbnb 14%, Expedia 18%, Despegar 17% y cero por defecto. net no acredita liquidación ni rentabilidad | Eventos y liquidaciones reales conciliados |

Estas pérdidas P0 no amplían 1A. Priorizar después la primera captura antes de pantallas.
Para esa futura corrida usar un único cliente desde BEGIN ISOLATION LEVEL REPEATABLE READ
hasta COMMIT o ROLLBACK. Dentro de esa misma transacción tomar pg_try_advisory_xact_lock
por instalación, conjunto y corte antes de leer las fuentes. Si está ocupado, abandonar la
transacción sin esperar. Revalidar identidad, estado y unicidad dentro de la transacción.
La clave única cubre también carreras con una instantánea antigua. Ante conflicto,
releer la corrida desde otra transacción. El bloqueo se libera al terminar la transacción.
Registrar inicio y fallo en transacciones independientes. No hay capturador en 1A.

## Preparación y reversión exclusivamente en laboratorio

El único consumidor es base.test.ts. Ejecutar desde la raíz con dependencias del
lockfile y XENIA_PG_BIN apuntando al directorio de binarios de PostgreSQL 17
(incluidos pg_dump y pg_restore).

    node --import tsx --test server/executive/base.test.ts

El fixture crea un clúster temporal sin TCP. No pasar URLs, credenciales de hoteles
ni archivos de entorno. Las pruebas crean su configuración sintética en memoria.
No existe CLI de activación ni importación desde el PMS.

1. Preparar primero el PMS de prueba. prepareExecutive(pool, context) requiere
   un pool propio del laboratorio y una autoridad externa del servidor para
   ese destino. Xenia verifica además binding y estado de recuperación.
   Maran utiliza sus identificadores locales. El conjunto se identifica por UUID.
   La autoridad del ensayo sólo sirve en el clúster privado temporal. El nombre
   y OID de la base no identifican globalmente una instalación. No reutilizar
   esta autoridad para clones físicos o producción.
2. Se toma el bloqueo transaccional de preparación del PMS y, en Xenia,
   el compartido de recuperación. Las tres tablas de public se crean juntas.
   Ninguna concesión automática. Repetir valida estructura, versión e identidad.
   Preparación y consulta comparten validateSchema. En cada ejecución compara
   el catálogo físico con huellas SHA-256 de referencia obtenidas del DDL v1
   en tablas limpias de PostgreSQL 17.12. Se usa JSON.stringify de [fields, rules]
   con columnas en orden físico y restricciones ordenadas con COLLATE "C".
   La nulabilidad se comprueba mediante attnotnull. El tipo de relación,
   persistencia y protección de escritura se verifican aparte. La prueba de
   instalación desde cero detecta divergencias entre DDL y huellas. Un cambio
   de representación en otra versión de PostgreSQL puede exigir revisión.
   No recalibrar las huellas a partir de una instalación en uso.
3. inspectExecutive está apagado por defecto y retorna antes de obtener conexión.
   Si se solicita la consulta, valida en la misma conexión de sólo lectura,
   sin DDL ni reparaciones. Mantiene ACCESS SHARE hasta terminar la transacción
   para evitar DDL que requiera ACCESS EXCLUSIVE durante la consulta.
   La simulación requiere además enabled, autorización de continuidad y
   can_inspect del principal autenticado por el servidor. SourceV1 sólo ofrece
   una descripción sintética. No recibe acceso a la base. Desactivar la opción
   del servidor conserva todos los datos. Para revertir, usar el PMS base sin
   llamadas al módulo. No eliminar tablas ni alterar el modelo exportado.
4. Restaurar siempre en base vacía aislada sin autorización de ejecución.
   En Xenia se probó el volcado custom y pg_restore transaccional sin propietario
   ni ACL, con las funciones y triggers de recuperación. Se simularon los estados
   frozen y restored. No equivale a una transferencia completa con Central.
   En Maran crear el esquema común y el DDL opcional de la versión con contexto
   de preparación de laboratorio, aplicar el SQL de datos en el destino vacío
   preparado y volver a verificar identidad y estructura. No ejecutar ese SQL
   en una base en uso. Maran no recibe triggers que dependan de xenia_pms.
5. Verificar datos, restricciones, grants propios y rechazo de un rol ajeno.
   Los permisos funcionales son filas de executive_permissions. Los ACL
   arbitrarios de PostgreSQL no viajan en estos respaldos. La política del
   laboratorio no concede acceso a PUBLIC. No hay reactivación automática.
   Un futuro despliegue deberá verificar roles efectivos y la autoridad externa
   de cada instalación antes de permitir lectura o escritura.

La prueba de reversión ejecuta el setup y el informe de alojamiento del código
base sin integración de Executive. No prueba una actualización de binarios en
producción, recuperación prolongada, carga anual ni una interfaz de usuario.
