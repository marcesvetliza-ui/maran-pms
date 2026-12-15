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
el monitor de Maran además exige el último turno programado. Datos desconocidos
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
