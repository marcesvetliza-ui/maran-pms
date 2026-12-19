# Recuperación controlada de un PMS independiente

Esta entrega permite ensayar respaldo y recuperación de un PMS `custom` con identidad y base exclusivas. Conserva el modo registrado: `qa`, `commercial_setup` o `commercial_validation`. **No habilita operación productiva** (`readyForProduction=false`). No requiere un cliente real para probarse.

El respaldo incluye PostgreSQL, su esquema, secuencias, registros de operación y auditoría, configuración recuperable sin las claves del servicio y los archivos de una carpeta declarada. Las sesiones y solicitudes de inicio de sesión se excluyen. `freeze-backup` combina mantenimiento y copia; `backup` obtiene una copia online sin detener las operaciones. La base central sigue verificando permisos y revocaciones actuales.

## Qué queda protegido

- El archivo usa AES-256-GCM, clave aleatoria de 32 bytes, nonce nuevo e integridad autenticada. Tiene permisos `0600`; la clave se guarda aparte, en custodia privada y fuera del repositorio. Perder la clave impide recuperar el archivo.
- El mantenimiento espera que terminen los escritores SQL ya iniciados y bloquea inserciones, cambios, borrados y `TRUNCATE` posteriores. Reiniciar el servicio o ejecutar la preparación no levanta ese bloqueo.
- La restauración exige la **misma revisión compilada** y configuración del establecimiento, una base nueva y una carpeta vacía. No tiene opción para borrar, sobrescribir, convertir de modo o reparar automáticamente otra instalación.
- Antes del traspaso se comprueban identidad, esquema, archivos y sesiones excluidas. Se emite una identidad de ejecución nueva, independiente del identificador estable de la base.
- El origen registra el respaldo en Xenia-Control. La administración de Xenia emite una ficha privada nueva para la misma instalación; esa rotación invalida los accesos previos. La activación verifica respaldo, revisión, base y credencial nueva y fija la única instancia aceptada. Un fallo antes de la confirmación conserva el bloqueo; repetir una confirmación ya aceptada no activa otra copia.
- La copia anterior sigue bloqueada en SQL y deja de poder verificar accesos en el panel. Un usuario revocado después del respaldo sigue revocado: no se vuelven a cargar sus permisos desde una copia antigua del panel.
- Cancelar el mantenimiento invalida permanentemente ese punto antes de permitir que el origen vuelva a escribir. Si ya se rotó la ficha, no se continúa con la clave anterior.

Esto protege el procedimiento soportado. Quien tenga privilegios de propietario de PostgreSQL puede alterar el esquema o desactivar sus controles; una copia manual de infraestructura debe permanecer detenida y no se habilita como recuperación por fuera de este circuito.

## Procedimiento de la administración técnica

Los comandos siguientes corresponden a una instalación de ensayo propia. No se ejecutan desde el navegador ni desde el asistente de soporte. No se pegan claves en el chat, en argumentos de comandos, logs o archivos versionados.

La imagen `Dockerfile.xenia-pms` incluye los clientes PostgreSQL 18. Fuera de esa imagen se requieren `pg_dump` y `pg_restore` compatibles con el servidor; `XENIA_RECOVERY_PG_BIN` permite indicar su carpeta. El respaldo conserva las versiones del servidor y de `pg_dump`. Se rechaza un `pg_restore` más antiguo que el dump y un servidor destino más antiguo que el origen o que los clientes utilizados. Con la imagen de clientes 18, el destino debe ser PostgreSQL 18 o posterior; no se restaura en 14, 15, 16 o 17 con esos clientes. CI conserva las pruebas con herramientas compatibles de la distribución y agrega recuperación y respaldo cifrado sobre PostgreSQL 18 en un clúster descartable con datos ficticios.

1. Conservar la imagen/revisión exacta que está ejecutando el PMS, su ficha, configuración de despliegue y secretos en custodia privada. Verificar que el PMS esté confirmado como activo en Xenia-Control. Programar una ventana de mantenimiento y detener los procesos de la instalación, incluidos trabajadores o escritores de archivos. Estos perfiles aislados no habilitan carga de archivos ni integraciones externas; si se incorporan luego, deben declarar todos sus directorios y coordinar su detención.
2. Preparar una carpeta de archivos exclusiva (`XENIA_RECOVERY_FILES_ROOT`). Si el perfil no tiene archivos mutables, declarar una carpeta vacía explícita. Definir `XENIA_RECOVERY_ARCHIVE`, fuera de esa carpeta, y `XENIA_RECOVERY_KEY_FILE`, fuera del repositorio. Crear una clave privada con `npm run xenia:pms:recovery -- keygen` y custodiar una copia separada del respaldo. No reutilizar `SESSION_SECRET` ni el secreto del panel como clave de cifrado.
3. Con la configuración del origen, ejecutar `npm run xenia:pms:recovery -- freeze-backup`. La base queda `frozen`. Guardar el archivo cifrado y la clave en ubicaciones privadas separadas. Verificar que el archivo se conserve fuera del disco de la instalación antes de considerarlo respaldo durable.
4. Ejecutar `npm run xenia:pms:recovery -- register` desde el origen con su ficha todavía vigente. Xenia-Control registra ese archivo exacto y su identidad. Repetir este comando sobre el mismo respaldo no crea otro punto.
5. Preparar una base PostgreSQL **nueva y vacía** y otra carpeta de archivos vacía. Usar la misma imagen/revisión y configuración recuperable del establecimiento, cambiar `DATABASE_URL`, emitir un `SESSION_SECRET` nuevo y mantener el destino sin tráfico. Con el archivo y la clave privados disponibles, ejecutar `npm run xenia:pms:recovery -- restore`. El destino queda `restored`, sin admitir escrituras ni accesos operativos.
6. Desde Xenia-Control, la administración de Xenia vuelve a emitir la ficha de **esa misma instalación**, conservando modo y origen. Cargar el nuevo `XENIA_PMS_CLIENT_SECRET` sólo en el servicio de reemplazo; conservar el identificador de cliente y de establecimiento. El origen anterior queda detenido. Ejecutar en el destino `npm run xenia:pms:recovery -- activate`.
7. Sólo después de una activación confirmada, dirigir el tráfico del origen exclusivo al servicio nuevo. Ingresar desde Xenia, revisar habitaciones, reservas, folios, Caja, diferencia del cierre y archivos. No volver a cobrar ni cerrar una operación ya registrada: sus identidades y resultados se conservan. Mantener la copia anterior detenida y retirar su acceso a la base y secretos.

`npm run xenia:pms:recovery -- status` consulta el estado local sin mostrar secretos. La habilitación no debe hacerse cambiando esa tabla o variables a mano.

Para recuperar una copia online creada con `backup` o descargada del [almacenamiento externo](RESPALDOS_EXTERNOS.md), seleccionar el archivo y ejecutar `freeze-source` con la configuración del origen, durante la ventana de mantenimiento. Después continuar con `register`, restauración en destino vacío, ficha nueva y `activate`. La copia online por sí sola no autoriza un reemplazo.

Para cancelar antes de rotar la ficha, usar el archivo original y `npm run xenia:pms:recovery -- resume`. Primero se invalida el punto en el panel y después se libera la base de origen. Si falló el respaldo y no llegó a generar un archivo completo, o se perdió el archivo/la clave antes de rotar la ficha, `cancel-source` cancela ese intento antes de liberar el origen. No se usa para una copia ya restaurada o habilitada. Con el panel caído el comando conserva el bloqueo.

Una restauración interrumpida deja el destino bloqueado. Revisar el error y preparar otro destino nuevo; el comando no limpia el destino parcialmente restaurado. Si la confirmación remota terminó pero falló el guardado local, repetir `activate` sobre esa misma copia permite terminar el traspaso.

## Límites y validación

La versión 1 rechaza respaldos que superen 128 MiB de dump, archivos individuales de 8 MiB, 32 MiB de archivos en total o 1.000 archivos; también rechaza enlaces simbólicos, rutas de escape y archivos especiales. No omite silenciosamente contenido. Este formato acotado sirve al ensayo de la base configurable; un volumen mayor requiere una versión de respaldo por streaming, validada antes de usarla.

`npm run xenia:pms:recovery:test` crea clústeres y archivos descartables. Comprueba cifrado, clave errónea, alteraciones, rutas, base no vacía, identidad/revisión, drenaje de transacciones, bloqueo con snapshots anteriores, restauración de todas las tablas de negocio y secuencias, sesiones excluidas, reintentos financieros, rotación de instancia, revocaciones y cancelación. Las pruebas no usan hoteles reales, OpenAI, Resend ni servicios bancarios.

La migración central 4 es aditiva; no modifica los digests de las migraciones 1, 2 o 3 ni regenera claves o permisos existentes. El setup del PMS prepara su esquema de recuperación y los bloqueos sin sembrar datos de hotel ni volver a otorgar permisos revocados.

El [job de respaldos externos](RESPALDOS_EXTERNOS.md) y la [recuperación controlada del panel central](RECUPERACION_PANEL_CENTRAL.md) tienen circuitos y pruebas propios. La activación de un proveedor real, el ensayo de desastre con la base central perdida, la continuidad ante su caída y el perfil productivo con actualización/reversión siguen pendientes.
