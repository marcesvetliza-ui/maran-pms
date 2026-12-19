# Gobernanta y mantenimiento del PMS común

Estos módulos reutilizan las pantallas, reglas y registros de Maran. La habilitación se realiza por propiedad de Xenia y conserva su nombre, diseño, datos, configuración y permisos. El ensayo continúa en `commercial_validation`, con `readyForProduction=false`; esta entrega no acredita la paridad completa ni habilita proveedores externos.

## Alcance

Gobernanta incluye tareas y planificación por fecha, personal operativo y disponibilidad, asignaciones, limpieza, inspección, camaje y preparación, objetos perdidos, registro de caja fuerte, préstamos y consulta de inventario del área. La tarea de limpieza generada por un egreso forma parte del mismo circuito: asignarla no crea otra tarea igual. Las tareas futuras se planifican sin poder iniciarlas antes de su jornada.

Mantenimiento incluye fichas de equipos, historial de órdenes y sus cambios, personal operativo, órdenes de trabajo, asignación, ejecución y cierre, bloqueos de habitaciones, preventivas generales y por habitación. Los bloqueos siguen usando las reglas y tablas comunes que consulta Planning. Registrar personal operativo no crea una cuenta de acceso. Los selectores comunes de técnicos incluyen ahora ese personal activo, además de los usuarios suministrados por la API de mantenimiento; no se mezclan datos de propiedades.

## Preparación por establecimiento

`XENIA_PMS_HOUSEKEEPING_ENABLED` y `XENIA_PMS_MAINTENANCE_ENABLED` son independientes y tienen valor predeterminado `false`. Requieren `custom`, validación comercial y operaciones de ensayo habilitadas. Gobernanta requiere además la planilla diaria ya preparada con `XENIA_PMS_DAILY_REPORT_ENABLED=true`; la planilla puede seguir habilitada sin el resto de gobernanta.

Sobre una instalación existente, antes de habilitar las opciones en la aplicación:

```sh
node dist/xenia-pms/operational-modules.js
node dist/xenia-pms/operational-modules.js --apply --confirm-property UUID_DE_ESTA_PROPIEDAD
```

El primer comando revisa sin modificar. El segundo exige la propiedad exacta, su identidad de instalación y estado de recuperación listo, el modelo común aprobado y las dependencias físicas correctas. Debe precederlo una copia reciente. No importa datos del hotel, crea usuarios de prueba, reemplaza configuraciones ni configura proveedores. Una instalación nueva y vacía puede preparar sus módulos seleccionados durante el alta; el arranque de una instalación existente sólo comprueba la preparación aplicada.

La preparación de mantenimiento reutiliza los mismos SQL aditivos de Maran: seis tablas de equipos y preventivas por habitación, sus claves, restricciones, índices e historial, y la columna nullable `preventive_tasks.last_overdue_days` usada por las preventivas comunes. No ejecuta todo el historial de migraciones del hotel.

El registro `xenia_pms.operational_module_schema` guarda las versiones `20261219-housekeeping-v1` y `20261219-maintenance-v1` y su huella por módulo. La referencia de tipos procede de PostgreSQL 18 descartable y no contiene filas, valores predeterminados ni claves. Comprueba las columnas utilizadas y, para las nuevas tablas, restricciones e índices válidos, función de historial sin privilegios adicionales y disparador activo. La obligatoriedad de cada columna se verifica mediante `attnotnull`; las entradas de restricciones `NOT NULL` que PostgreSQL 18 añadió a su catálogo no se duplican en la comparación con versiones anteriores. Un objeto existente incompatible se rechaza; no se repara silenciosamente.

## Permisos y límites

Se conservan las reglas de los componentes comunes. Las concesiones iniciales de Xenia para administración, gerencia y recepción proceden del catálogo de Maran y se registran una sola vez. Una concesión retirada no se repone al repetir la preparación. Consulta no recibe acceso a los módulos nuevos. La recepción mantiene los límites del catálogo, incluida la denegación de gestión de personal de gobernanta y de edición de equipos sin permiso.

La autorización requiere tanto la capacidad de la propiedad como el permiso local. Sólo se admiten los métodos y rutas nativos enumerados para cada módulo. La ruta de la planilla diaria se reserva expresamente para su autorización de consulta; no puede coincidir con una escritura de tarea. Los demás módulos y proveedores conservan sus restricciones.

La central mantiene cinco perfiles generales. La incorporación de perfiles operativos específicos y su asignación por establecimiento continúa pendiente; esta entrega no concede permisos globales para resolver esa diferencia.

## Recuperación y comprobaciones

Las copias de recuperación conservan ambas capacidades y rechazan una configuración distinta al restaurar. Las tablas nuevas y el registro de preparación quedan dentro de la barrera de escrituras de recuperación. Se conservan el historial de equipos, sus órdenes, secuencias y las reglas anteriores de sesiones e identidad. La renovación de la jornada de limpieza reutiliza el programador común y sus escrituras también quedan sujetas a esa barrera.

```sh
npm run check
npm run xenia:pms:build
npm run xenia:pms:commercial:modules:test
npm run xenia:pms:recovery:test
npm run xenia:pms:customer:test
```

La aceptación compilada tiene un quinto perfil con módulos operativos y conserva los cuatro perfiles anteriores. Comprueba las pantallas y los registros persistidos, reintentos, la tarea automática de egreso, asignación y disponibilidad, confirmaciones de limpieza, equipo/técnico/orden, historial, bloqueos y preventivas, además de límites de recepción, consulta, revocación y aislamiento. Las pruebas PostgreSQL comunes se ejecutan en una base local descartable identificada como prueba, nunca con una conexión operativa.

Los resultados concretos de CI, copias y publicaciones se registran en la PR y en el documento maestro de seguridad. Una compilación o prueba local no acredita por sí sola la instalación publicada.
