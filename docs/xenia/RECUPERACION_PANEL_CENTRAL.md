# Recuperación controlada del panel central

El panel dispone de un circuito propio de respaldo y recuperación. No se restaura una base antigua y se habilitan sus accesos automáticamente: la copia recuperada comienza con **todas las cuentas importadas inactivas, las conexiones PMS deshabilitadas, las claves anteriores anuladas y todos los puntos antiguos de recuperación PMS cancelados**. Las sesiones, autorizaciones y leases transitorios no se incluyen en el respaldo.

La nueva administración de recuperación usa un usuario nuevo y una contraseña privada. Después del traspaso, el panel muestra un aviso para revisar cuentas, permisos y conexiones antes de habilitarlos. Confirmar esa revisión registra la decisión; no habilita ninguna cuenta, hotel o módulo por sí solo. Así, una cuenta revocada después de la fecha del respaldo no reaparece activa al recuperarlo.

## Alcance comprobado

- Respaldo online consistente mediante `pg_dump`, cifrado AES-256-GCM, con configuración recuperable sin valores de secretos y archivos declarados estables.
- Conservación del catálogo de clientes/establecimientos, asociaciones e historial. Las claves y sesiones activas se invalidan expresamente.
- Restauración sólo en base nueva y carpeta vacía, con la misma revisión compilada, origen y claves de configuración. Se conserva la identidad estable del panel y se emite una identidad de ejecución nueva.
- Bloqueo de SQL y HTTP en el origen durante el traspaso. El destino queda bloqueado hasta confirmar el retiro del origen.
- Traspaso idempotente: si falla después de retirar el origen, repetir sobre la misma copia completa la habilitación. Otra copia restaurada no puede reutilizar ese traspaso.

La recuperación **controlada** de esta entrega requiere que la base de origen siga accesible para verificar y retirar su autoridad. Si se perdió esa base, el destino permanece bloqueado: habilitar un reemplazo en ese caso requiere un procedimiento de cercado de infraestructura verificado por separado. Esta entrega no infiere que la instancia antigua esté detenida. Sigue pendiente ese ensayo de desastre y la continuidad de los hoteles cuando el panel no está disponible.

El respaldo del panel contiene el registro central, no las bases operativas independientes de los hoteles ni las antiguas bases separadas de demostración. Cada PMS `custom` tiene su propio respaldo. La restauración central deja todos los establecimientos en preparación hasta que la administración revise sus conexiones.

## Procedimiento técnico

Se ejecuta por la administración técnica, con secretos en custodia privada, no desde el asistente de soporte. No se pegan valores de claves en el chat, código, logs o argumentos.

1. Conservar la imagen/revisión exacta del panel, su configuración y secretos fuera del servidor. Definir `XENIA_RECOVERY_FILES_ROOT`, `XENIA_RECOVERY_ARCHIVE` y la clave de 32 bytes mediante `XENIA_RECOVERY_KEY_FILE` (archivo `0600`) o `XENIA_BACKUP_ENCRYPTION_KEY` (base64 privado).
2. `npm run xenia:recovery -- backup` obtiene una copia cifrada sin detener el panel. También puede descargarse una copia externa verificada con el [job de respaldos](RESPALDOS_EXTERNOS.md).
3. Preparar otro destino con base exclusiva y carpeta vacía, la misma revisión, `XENIA_CONTROL_DEMO=false` y un `XENIA_CONTROL_SESSION_SECRET` nuevo. Para la nueva administración, definir `XENIA_RECOVERY_OWNER_USERNAME`, `XENIA_RECOVERY_OWNER_NAME` y `XENIA_RECOVERY_OWNER_PASSWORD_FILE` (contraseña privada `0600`, de 12 caracteres a 72 bytes UTF-8). `npm run xenia:recovery -- owner-password` puede generar ese archivo sin imprimirlo.
4. Ejecutar `npm run xenia:recovery -- restore` en el destino. Se preparan los registros y archivos, se desactivan los accesos importados y la copia queda `restored`, sin autoridad para operar.
5. En una ventana de mantenimiento, detener el proceso del panel antiguo. Con la configuración del origen y **el mismo archivo seleccionado**, ejecutar `npm run xenia:recovery -- freeze-source`. Espera a los escritores iniciados y bloquea los siguientes. No interrumpe ni restaura datos operativos de los PMS.
6. En el destino, definir la conexión privada `XENIA_RECOVERY_SOURCE_DATABASE_URL` de la base antigua. Ejecutar `npm run xenia:recovery -- activate`. El comando verifica el punto y retira definitivamente el origen antes de habilitar el destino. Mantener la instancia antigua detenida y retirar después sus accesos de infraestructura. La conexión antigua sólo se usa en este traspaso; el panel nuevo no depende de ella para operar después.
7. Dirigir el origen público exclusivo al servicio nuevo. Ingresar con la nueva administración. Revisar las cuentas y sus permisos actuales; regenerar las fichas PMS y cargar cada nueva clave sólo en su servicio correspondiente. Los usuarios y conexiones no se reactivan al iniciar, al repetir setup ni al confirmar el aviso.
8. Confirmar la revisión de accesos en el panel y comprobar una nueva copia externa de la instancia recuperada. El estado del respaldo no presenta registros antiguos como una verificación nueva.

`npm run xenia:recovery -- status` muestra el estado sin secretos. `cancel-source` permite cancelar un congelamiento **antes** de retirar el origen; eso invalida la activación de una copia preparada para ese punto. Después de retirarlo, el comando no permite reactivarlo. Un destino parcialmente restaurado no se limpia automáticamente: se investiga el error y se usa otro destino vacío.

Los límites del formato son los del PMS: dump de 128 MiB, archivos individuales de 8 MiB, 32 MiB en total, 1.000 archivos. Se verifica compatibilidad de versiones PostgreSQL antes de cargar datos. La imagen incorpora clientes 18, por lo que requiere destino PostgreSQL 18 o posterior. CI agrega un clúster descartable PostgreSQL 18 para probar la recuperación central, la del PMS y el respaldo cifrado; conserva además las pruebas con herramientas compatibles de la distribución. Las pruebas usan datos ficticios y no habilitan copias ni restauraciones operativas.

## Pruebas

```bash
npm run xenia:build
npm run xenia:recovery:test
npm run xenia:backup:test
```

Se usan clústeres y archivos descartables, navegador y un servidor S3 simulado. No se restauró un panel real, se creó un cliente real ni se enviaron datos a un proveedor de almacenamiento. El esquema de recuperación y el diario tienen versiones propias; las migraciones centrales 1–4 conservan sus digests. El perfil productivo continúa pendiente.
