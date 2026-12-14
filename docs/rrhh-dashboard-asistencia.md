# RRHH: resumen diario, contratos, turnos y fichadas

Esta entrega amplía RRHH sin modificar reservas, facturación, Caja ni las asignaciones de Housekeeping/Mantenimiento. Se prepara para revisión antes del despliegue. La conexión física al dispositivo requiere conocer su modelo y el archivo que puede exportar el programa de la PC.

## Pantalla inicial

Al entrar a Operaciones → Recursos Humanos se abre **Resumen del día**. Se puede elegir fecha y sector dentro del alcance autorizado. Muestra presencia registrada, turnos previstos, novedades vigentes, contratos activos para esa fecha, vencimientos dentro de 30 días y pendientes administrativos. Colaboradores, Pendientes y Configuración siguen disponibles; Asistencia y turnos requiere su permiso específico.

Los nombres abren el legajo mediante navegación interna. Un contrato futuro puede registrarse en la pestaña Contratos del legajo, editarse con control de versión y desactivarse conservando el registro y la auditoría. El vencimiento sólo avisa: no ejecuta una baja del colaborador. El alta del contrato no modifica las fechas laborales existentes del legajo.

Las novedades del resumen tienen estado registrado o aprobado y un período que incluye la fecha elegida. Las solicitudes pendientes no se presentan como ausencias autorizadas. Sin fecha final, la novedad corresponde únicamente al día de inicio. La información confidencial se oculta a quien no tenga permiso; una ausencia confidencial aprobada puede aparecer como **Ausencia autorizada**, sin descripción, certificado ni motivo médico. Los seguimientos pendientes se consultan en Pendientes. Los adjuntos se incorporan en Xenia con acceso protegido; ver [Adjuntos de legajos](rrhh-adjuntos-xenia.md).

## Presencia y tiempo

- Los turnos son planificación: no generan fichadas ni prueban presencia. Se permite un turno nocturno de hasta 24 horas y varios tramos sin superposición. Cancelar un turno conserva las fichadas.
- Las entradas/salidas originales conservan fecha, código externo, origen, recepción e identificador. No hay API de edición o eliminación del original.
- Un ingreso sin salida puede mostrar presencia registrada sólo si no hay inconsistencias y se recibieron datos recientemente de todos los orígenes activos vinculados a esa persona. Después de 15 minutos sin recepción se pide sincronizar o confirmar; después de 24 horas sin salida se marca para revisar. La pantalla se actualiza cada minuto y muestra la fecha de cálculo.
- Las fichadas no prueban por sí solas la presencia física: el conector necesita recibir una exportación correcta y actual del dispositivo. No se infiere presencia por acceso al PMS, tareas realizadas ni horarios programados.
- El detalle diario conserva las fichadas visibles y el tiempo calculado por intervalos. Los turnos nocturnos se reparten por medianoche argentina. Los períodos cerrados se recortan al día consultado; un intervalo incompleto o repetido muestra un aviso.
- Los totales por período admiten hasta 31 días y ofrecen detalle día por día y CSV. Son **tiempo registrado**, sin liquidación de haberes, cálculo de horas extra, descuentos ni reglas del convenio. Una falta de fichadas no equivale a una ausencia.

Una corrección requiere motivo, puede agregar una fichada faltante, reemplazar un original o anular su efecto. No se aplica hasta que otra persona con permiso la aprueba. Se conserva el original. Se puede rechazar la solicitud. Una aprobación equivocada puede revocarla otra persona autorizada, indicando motivo y conservando la auditoría; luego puede prepararse una nueva corrección. La baja de un colaborador no borra sus registros históricos.

## Permisos por rol

En Configuración → Permisos por Rol → Recursos Humanos, además de los permisos existentes:

| Permiso | Alcance |
|---|---|
| Consultar presencia, turnos y fichadas | Habilita asistencia y reportes dentro de los sectores/personas asignados. Requiere consultar RRHH. |
| Planificar turnos e importar o corregir fichadas | Registra turnos, importa lotes y solicita correcciones. Requiere consulta de asistencia. |
| Aprobar correcciones de asistencia | Aprueba/rechaza solicitudes y permite revocar aprobaciones con los controles de autoría. Requiere consulta de asistencia. |

Exportar asistencia requiere también Exportar padrón. Configurar fichadores, generar/revocar sus claves y vincular códigos requiere Configurar RRHH y acceso global. Las claves nuevas se muestran una vez; no se guardan en el navegador. Los permisos se inicializan únicamente para administrador; no se amplían otros roles automáticamente.

## Conexión con la PC del fichador USB

El PMS en la nube no puede leer directamente un USB conectado a otra computadora. Esta entrega ofrece dos entradas, que comparten las mismas validaciones e idempotencia:

1. **Importación supervisada:** exportar CSV/TXT delimitado desde el programa existente; seleccionar origen, columnas, formato de fecha y valores de entrada/salida. Revisar nombres, horarios y movimientos antes de confirmar. Se admiten hasta 1.000 registros por lote y archivos de hasta 2 MB. Las filas rechazadas no se guardan parcialmente dentro del lote.
2. **Conector local:** `script/hr-clock-connector.py` lee ese archivo en la PC autorizada y envía sus registros por HTTPS a `/api/hr/clock-ingest`. No instala drivers ni lee huellas, plantillas biométricas o fotografías. Necesita Python 3 y que el programa del dispositivo produzca un archivo exportable, idealmente actualizado automáticamente.

El conector puede descargarse desde **Asistencia y turnos → Fichador e importación → Descargar conector para la PC**. En la PC se ejecuta el archivo descargado como `python hr-clock-connector.py ...`; los ejemplos siguientes usan su ruta dentro del repositorio.

Configurar un origen por dispositivo/exportación, vincular explícitamente cada código con su legajo y guardar la clave del conector sólo en la PC autorizada. Es distinta de la clave de cifrado del respaldo. La base del PMS guarda únicamente su hash. Desactivar el origen o rotar su clave revoca la recepción. La clave no permite consultar legajos ni modificar los originales.

Archivo de ejemplo con personas ficticias, separador punto y coma y hora argentina:

```csv
codigo;fecha_hora;movimiento
001;2026-12-01 08:00:00;Entrada
001;2026-12-01 16:00:00;Salida
```

Validación local, sin enviar:

```sh
python script/hr-clock-connector.py fichadas.csv
```

Para enviar, el operador configura `HR_CLOCK_URL=https://maranpms.com.ar/api/hr/clock-ingest` y `HR_CLOCK_TOKEN` mediante el almacén de secretos o el entorno protegido de la PC. No incluir la clave en argumentos, GitHub, planillas o tickets. Ejecutar:

```sh
python script/hr-clock-connector.py fichadas.csv --send --watch
```

El conector admite `--delimiter`, `--encoding`, `--code-column`, `--time-column`, `--direction-column`, `--in-value`, `--out-value` y `--date-format` (`ymd`, `dmy`, `iso`). Por defecto, los horarios locales son UTC−03:00 y requieren segundos. El formato ISO exige zona horaria. La espera es de 60 segundos, mínimo 30; sin `--send` sólo valida. Para funcionamiento permanente, el operador debe configurar inicio y supervisión en el Programador de tareas de Windows, con una cuenta restringida y acceso al archivo exportado. No se instala una tarea ni se modifica el programa viejo desde esta rama.

La repetición de exportaciones solapadas es segura. Se comparan referencia y contenido, y se deduplican también código, instante y dirección dentro del origen. Una referencia que cambia sus datos se rechaza y exige una corrección. Un código desconocido rechaza su lote; el conector divide archivos grandes en lotes de 1.000, por lo que los lotes anteriores confirmados permanecen guardados si falla uno posterior. Reenviar resuelve la continuidad sin duplicarlos. Los códigos que ya tienen historia no pueden reasignarse a otra persona dentro del mismo origen; se requiere separar esa nueva etapa del dispositivo.

**Pendiente para la puesta en marcha física:** confirmar modelo del lector, ubicación/formato real de su archivo, zona horaria y significado exacto de sus códigos de entrada/salida. Si el programa no exporta, hará falta un adaptador específico a su base o al SDK del fabricante. No se ha validado el hardware del hotel ni se presume esa conexión como activa.

## Vincular varios códigos con legajos existentes

En **Fichador e importación**, después de elegir un origen activo, quienes ya
pueden configurar fichadores con acceso global pueden abrir **Cargar CSV de
códigos**. El archivo debe tener las columnas `codigo_fichador` y `legajo_pms`;
se permiten otras columnas, pero no se usan para buscar personas.
Se conservan ceros iniciales y se requiere una correspondencia única
por número de legajo del padrón disponible. No se crean colaboradores ni se
atribuyen identidades por nombre.

La revisión muestra código, legajo y nombre actual del PMS. **Confirmar vínculos**
usa la misma ruta individual, permisos, protección del historial y auditoría de
la vinculación existente. Antes de escribir vuelve a consultar los vínculos;
rechaza la carga si algún código está asociado a otra persona. Omite los que ya
coinciden. Cada alta lleva una condición de vínculo esperado que se comprueba
bajo el bloqueo del origen: si otro operador lo vinculó entretanto a otra
persona, se rechaza ese guardado. La edición individual conserva su comportamiento.
No es un lote transaccional: si un vínculo falla, conserva los
anteriores e informa cuántos quedaron; reintentar omite los ya guardados.
Cambiar de origen descarta la revisión; durante el guardado se deshabilita el
selector. Cerrar o sólo revisar no modifica el PMS. Esta carga no importa
fichadas, cambia turnos ni calcula horas extras. No requiere migración ni amplía
roles. Las escrituras conservan la exigencia del respaldo privado verificado.

## Respaldo y despliegue

Se agregan seis tablas exclusivas en `hr_private`: contratos, turnos, orígenes, códigos, fichadas y correcciones. El formato de respaldo de datos pasa a versión 2 e incluye las trece tablas. Se mantiene el contenedor de cifrado AES-GCM y se siguen verificando las copias de versión 1, que contienen las siete tablas anteriores. La recuperación real exige que todas las tablas RRHH estén vacías; nunca reemplaza legajos existentes ni datos operativos del PMS.

Antes del uso, aplicar las migraciones y comprobar un nuevo respaldo versión 2 en el volumen privado existente. Las escrituras y la recepción del conector permanecen bloqueadas hasta que el respaldo privado se guarde y verifique. El backup general y su correo no incorporan estos datos. Seguir la custodia de claves, retención y recuperación de [Respaldo privado](rrhh-respaldo-privado.md).

## Verificación de esta revisión

- Base: `main` en `8e691a2d`. Sin despliegue ni cambios de datos/configuración en producción.
- TypeScript, compilación de producción y control de fechas correctos.
- 56 pruebas PostgreSQL de RRHH, respaldo y Housekeeping; se repitieron las ocho del dashboard/asistencia después de completar la auditoría de contratos.
- 81 pruebas de interfaz y reglas compartidas, incluidas sesión, Grupos, permisos y conservación de borradores; se repitieron las 19 de RRHH/reglas nuevas después de ajustar la vista inicial.
- 1.488 casos de servidor verificados: la ejecución general detectó sólo un PDF versionado ausente por el checkout parcial; al reponerlo pasaron los cinco casos de ese archivo, sin modificar las pruebas.
- Nueve pruebas del circuito de reservas con autenticación real sobre una base local descartable y tres pruebas del conector Python, sin comunicaciones reales al hotel.
- Chromium de escritorio, tablet y teléfono: resumen inicial, navegación al legajo, contrato, revisión/confirmación de importación y reporte por período; sin errores de página ni desborde horizontal en teléfono. Datos ficticios.
- Respaldo versión 2 probado con recuperación real de las trece tablas en una base vacía; comprobación de las copias de versión 1 y preservación de las tablas del PMS.
- El hardware del hotel, su exportación y una instalación permanente en la PC requieren la validación indicada en la sección del conector.
