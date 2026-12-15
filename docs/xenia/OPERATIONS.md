# Supervisión de los servicios principales

La vista Supervisión distingue Maran PMS, Xenia Control y el asistente compartido
del catálogo de establecimientos. El consumo del asistente es global para ese
servicio; no se atribuye a un hotel ficticio. No incluye la factura de Railway.

La central comprueba su estado y su registro de copias externas al consultar el
panel. Los snapshots nativos de Railway y los ensayos de recuperación se revisan
por separado. Una copia externa ausente no significa que no existan snapshots.

## Recepción

Las fuentes `maran` y `assistant` tienen credenciales independientes, configuradas
en `XENIA_OPERATIONS_MARAN_SECRET` y `XENIA_OPERATIONS_ASSISTANT_SECRET`.
No configurarlas mantiene su recepción deshabilitada. Las credenciales sólo
autorizan un GET de desafío y un POST de observación para esa fuente; no dan
acceso al panel, a datos de usuarios ni a comandos de recuperación.

El productor solicita `/api/operations/:source/challenge` y vincula la señal al
runtime de la central. El receptor valida el alcance, el esquema cerrado, las
fechas y el día de Argentina, bajo el bloqueo de recuperación. La tabla nueva
recibe el mismo bloqueo de escritura que el resto de la central. Un cambio de
runtime o de credencial invalida señales anteriores. Repetir un envío no renueva
su fecha de recepción. Sólo un administrador de plataforma puede leer el resumen.

Las señales vencen a los 15 minutos. Las copias verificadas vencen a las 18 horas;
los monitores de Maran y del asistente además exigen el último turno programado
(con 30 minutos de gracia para el asistente). Datos desconocidos
no se convierten en consumo cero. La interfaz también envejece señales sin
necesidad de otra consulta y descarta respuestas pendientes al salir de sesión.

## Productores

`node dist/xenia-control/operations.js send-once` requiere
`XENIA_OPERATIONS_ENABLED=true`, `XENIA_OPERATIONS_SOURCE`,
`XENIA_OPERATIONS_CENTRAL_ORIGIN`, `XENIA_OPERATIONS_SOURCE_ORIGIN` y
`XENIA_OPERATIONS_SECRET`. Está deshabilitado antes de leer credenciales o
consultar la red cuando falta la habilitación explícita. Cada fuente valida su
proyecto y ambiente de Railway. Los orígenes centrales y privados son cerrados.

Maran usa GET del health de la aplicación y el monitor de manifiestos de Maran
copiado sin cambios de main `c46c5f6f44c01011cf5b25d10cbf581e5267e3b6`.
Necesita sus tres variables existentes `MARAN_R2_ACCESS_KEY_ID`,
`MARAN_R2_SECRET_ACCESS_KEY` y `MARAN_BACKUP_ENCRYPTION_KEY`. Sólo recibe ese
subconjunto, sin conexión de base ni token de Railway. El monitor usa LIST/GET y
autentica el manifiesto; no descarga los archivos ni acredita restauración.

El asistente usa GET `/health` y `/usage` con sus variables existentes
`SUPPORT_INSTALLATION_ID`, `SUPPORT_APP_VERSION` y `SUPPORT_SHARED_SECRET`.
El consumo es agregado; no solicita conversaciones, casos, avisos ni destinatarios.
Las variables `XENIA_ASSISTANT_BACKUP_*` permiten al lector existente verificar
propietario, último intento y recibo firmado en R2. No descarga archivos, no
escribe objetos y no expone nombres de objetos ni claves a la central.

Cada ejecución tiene un plazo total de 25 segundos, sin reintentos. La
supervisión del asistente limita la lectura de evidencia a 25 solicitudes y 8
segundos. La ejecución periódica pertenece a un worker aparte: no se inicia un
temporizador dentro del panel. Se debe comprobar un envío manual antes de
programarlo; frecuencia prevista de 10 minutos, una réplica y 1 vCPU/500 MB como
límites. Estos límites no son un tope de facturación. No hay modelos, correo,
órdenes financieras ni escrituras en las bases de origen.

La custodia de claves, los avisos de fallos y el ensayo de recuperación siguen
siendo controles separados. Un manifiesto o un recibo correcto no acredita por
sí solo que una aplicación haya sido recuperada y probada funcionalmente.

## Avisos del respaldo del asistente

`XENIA_OPERATIONS_ALERTS_ENABLED=true` habilita avisos al operador existente.
Requiere `XENIA_OPERATIONS_ALERT_FROM`, `XENIA_OPERATIONS_ALERT_TO`,
`XENIA_OPERATIONS_ALERT_API_KEY` y `XENIA_OPERATIONS_ALERTS_START` (primer turno
UTC, por ejemplo `2026-12-15T18`). Las direcciones se toman de la configuración
ya aprobada del asistente; no se aceptan destinatarios en una petición al panel.
Las variables se validan antes de hacer consultas. No hay correos al importar
el módulo o cuando el indicador está deshabilitado.

El monitor espera copias a las 06 y 18 UTC (03 y 15 de Argentina), con 30 minutos
de gracia. Avisa si no puede confirmar una copia del turno más reciente, incluso
si la copia anterior tiene menos de 18 horas, o si falla el acceso al receptor.
No avisa por copias anteriores al primer turno habilitado. Cada aviso tiene
texto estable sin datos del sistema, conversaciones, adjuntos o claves, un único
destinatario y la misma clave de idempotencia de Resend durante todo el turno.
La idempotencia del proveedor evita duplicados de los controles cada diez minutos;
no sustituye el seguimiento de entrega del correo. Hay una sola solicitud de
hasta cinco segundos, sin reintentos dentro de la ejecución. El worker con avisos
usa un timeout externo de 40 segundos y conserva los límites de CPU y memoria.

El primer ensayo usa un proveedor ficticio. Un resultado `accepted` sólo prueba
que el proveedor aceptó la solicitud, no que el operador recibió el mensaje.
Una copia correcta no envía correo de prueba ni de éxito. El monitor necesita
que Railway ejecute el worker; un observador en otro proveedor sería una capa
adicional para detectar una interrupción completa de ese plano de ejecución.

## Copia automática del asistente

Después de acreditar una copia real y su recuperación técnica aislada, el worker
existente puede programarse con `0 6,18 * * *`. El envoltorio revisado es
`server/xenia-operations/assistant-schedule.cjs`; se instala con sus bytes exactos
en el comando de arranque de la imagen de respaldo existente, sin descargar código
al ejecutar. Requiere `XENIA_ASSISTANT_AUTOMATIC_ENABLED=true`; la bandera original
`XENIA_ASSISTANT_BACKUP_ENABLED` permanece en `false` y sólo el hijo recibe `true`.
Deshabilitar la bandera automática o retirar el cron detiene futuras copias.

El envoltorio limita el inicio a los primeros diez minutos de las 06 y 18 UTC,
valida proyecto, entorno, servicio, instalación, bucket, modo, archivos y revisión.
Mantiene el único intento atómico por turno, el límite de 16 MiB de volcado y
1 GiB de almacenamiento, sin borrar copias. `already_attempted` y `busy` se
informan como saltos, nunca como copias verificadas. Sólo un resultado validado
`stored_verified` acredita que se escribió y autenticó el archivo remoto. El
plazo interno es 120 s; el comando externo usa 125 s y 5 s de terminación.
La revisión esperada está fijada: actualizar el asistente exige revisar también
esta configuración. El monitor y los avisos deben comprobarse antes de programar.
