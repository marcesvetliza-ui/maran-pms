# Respaldos externos verificables

La base configurable incluye un job S3 compatible, pensado para **Cloudflare R2** y adaptable a S3 estándar o Backblaze B2. Es un servicio separado del panel y de cada PMS, sin dominio público, que termina después de la copia. Los backups nativos de Railway siguen siendo una vía complementaria de recuperación.

Los archivos se cifran antes de salir del servidor. El job vuelve a descargarlos, verifica SHA-256, descifra y valida identidad/revisión antes de registrar éxito. Un recibo HMAC portátil vincula cada objeto a su contenido, punto, ejecución y establecimiento; permite verificar la descarga aunque no se conserve el diario SQL original. La clave de cifrado se custodia fuera del bucket y debe conservarse durante toda la retención de las copias que la usaron.

## Valores iniciales y límites

| Parámetro | Valor inicial |
| --- | --- |
| Frecuencia | 06:00 y 18:00 UTC, equivalentes a 03:00 y 15:00 de Argentina |
| Retención | 7 días |
| Límite de espacio | 1 GiB por bucket configurado |
| Intentos | 3 por ventana de 12 horas; sin ejecuciones simultáneas de una misma base |
| Tamaño del formato | Dump 128 MiB; archivos 32 MiB en total; archivo individual 8 MiB |
| Estado sin configuración | Deshabilitado, sin consultas a base ni almacenamiento |

La cuota se comprueba contando todo el contenido del bucket antes de subir. Superarla detiene la carga y registra error; no elimina una copia anterior para hacer lugar antes de comprobar otra. Es un límite del job, no un límite de facturación de toda la cuenta Cloudflare o Railway. Hay que presupuestar el conjunto de establecimientos y otros usos de esa cuenta.

La retención sólo borra objetos propios registrados, dentro del prefijo de esa identidad y con antigüedad suficiente, después de comprobar un reemplazo. No borra archivos ajenos, el marcador de identidad ni prefijos de otros hoteles. Una falla de retención se muestra como advertencia y conserva el resultado verificado de la nueva copia.

## Configuración por instalación

1. Elegir un **bucket privado distinto para el panel y para cada establecimiento**, sin acceso público ni dominio de publicación. El job fija un marcador raíz de identidad y rechaza usar un bucket asignado a otro panel u hotel, incluso si se cambia el prefijo.
2. Crear una credencial S3/R2 limitada a ese bucket. La credencial del job necesita leer, listar, escribir y eliminar objetos para aplicar retención. Puede usarse una credencial sólo de lectura para descargar una copia con su recibo ya existente.
3. Crear y custodiar una clave nueva de cifrado por instalación. `XENIA_BACKUP_PRIVATE_CONFIG_FILE=/ruta/privada/clave.env npm run xenia:backup -- keygen-env` genera un archivo `0600` sin imprimir el valor. Transferirlo por el mecanismo privado de secretos del despliegue y guardar otra copia en custodia separada. No se versiona ni se adjunta al bucket.
4. Usar la [plantilla sin secretos](examples/backup-r2.env.example). El job necesita la configuración de identidad del **mismo panel o PMS** y conexiones exclusivas de esa instalación. `control` utiliza `XENIA_CONTROL_DATABASE_URL`; `pms` utiliza su ficha `custom`. No se usa la conexión operativa de otro sistema ni se descubren credenciales de AWS automáticamente.
5. Crear el servicio de cron con `railway.xenia-backup-control.json` o `railway.xenia-backup-pms.json`, respectivamente, usando **la misma revisión/imagen** que el servicio respaldado. Antes y después de la copia se comprueba la revisión y la identidad del servicio vivo por `/healthz`; un despliegue diferente o un servicio no verificable detiene el intento. La base de origen permanece operativa durante `backup`.
6. Completar endpoint, bucket, credencial y clave privada. Mantener `XENIA_BACKUP_ENABLED=false` hasta revisar el destino y los límites; activarlo después de una prueba elegida por la administración. Los archivos de configuración no crean buckets ni servicios por sí solos.
7. Verificar una ejecución `verified` y descargar/restaurar una copia en un destino descartable antes de confiar en ese almacenamiento. Las pruebas automatizadas locales usan S3 simulado; no demuestran acceso a una cuenta R2 real.

Railway no comparte el volumen de un servicio con otro servicio de cron. Los perfiles aislados actuales no habilitan cargas mutables de archivos; `/app/recovery-files` es una carpeta privada vacía creada en ambas imágenes para declararlo explícitamente. La imagen/revisión conserva sus activos estáticos. Si un módulo incorpora archivos mutables, debe resolver su origen compartido y su consistencia de copia antes de incluirlo en este job. Declarar una carpeta vacía no constituye respaldo de archivos que vivan en otro volumen.

La cuenta técnica del job se limita a su instalación. Debe poder leer el snapshot y mantener su diario técnico; no necesita ejecutar operaciones comerciales, emitir facturas ni llamar a OpenAI. Las credenciales de almacenamiento y la clave de cifrado se configuran en el job, no se entregan al navegador ni a los empleados del hotel.

## Estado y recuperación

El panel muestra a la administración general el último intento y la última copia externa verificada de la **ejecución actual del panel**. Sin registros no informa protección activa. Más de 18 horas sin una comprobación se muestra como vencido. Un error posterior de lectura invalida la condición saludable del objeto.

`GET /api/admin/backup-status` es exclusivo de administración general. `GET /api/xenia/backup/status` en un PMS requiere su administración o la del cliente, y comprueba la sesión contra el panel. Las respuestas no incluyen claves, bucket, endpoint ni rutas de objetos. Cada cron mantiene su historial en su base; no se presume que el estado del panel cubra todos los hoteles.

Para descargar, definir `XENIA_BACKUP_INSTALLATION_ID`, `XENIA_BACKUP_OBJECT_KEY`, `XENIA_BACKUP_DOWNLOAD_PATH` y la clave privada correspondiente; ejecutar `npm run xenia:backup -- download`. El recibo firmado proporciona el digest; `XENIA_BACKUP_EXPECTED_SHA256` puede agregar una referencia de custodia externa. El destino debe ser un archivo nuevo. La descarga comprueba recibo, identidad, hash y cifrado antes de escribir el resultado.

Después se sigue el [procedimiento del panel](RECUPERACION_PANEL_CENTRAL.md) o el [del PMS](RECUPERACION_CONTROLADA.md). Para una copia online del PMS, se usa `freeze-source` sobre el archivo seleccionado y luego `register`, antes de rotar su ficha y activar el destino. Una descarga correcta no habilita una copia por sí sola.

Los errores quedan en el diario y en la salida del cron. El envío de avisos por Resend requiere un remitente verificado y configuración privada; no queda habilitado con esta entrega ni se envían respaldos como adjuntos por correo.

## Costos de referencia

Según la [documentación oficial de R2](https://developers.cloudflare.com/r2/pricing/), consultada el 9 de diciembre de 2026, Standard incluye 10 GB-mes, 1 millón de operaciones A y 10 millones B al mes, con salida directa desde R2 sin cargo. No se garantiza costo cero: se suman todos los buckets de la cuenta, sus operaciones y el uso de cómputo de Railway.

La tarifa Standard previa de US$0,015 por GB-mes pasa a US$0,0185 para nuevas suscripciones desde el 1 de enero de 2027; las anteriores a esa fecha mantienen la tarifa anterior hasta el 15 de marzo de 2027. Verificar la facturación de la cuenta antes de activar el servicio. Tener Cloudflare para DNS no implica tener una suscripción R2 activa. Resend se utiliza para correo, no como archivo de respaldos.
