# Activación de las copias de Maran

El titular autorizó publicar y activar el 10/12/2026 las dos copias diarias y los avisos únicamente en Maran, con los límites de la propuesta revisada. La recepción del correo de prueba ya fue confirmada por el titular.

Esta publicación conserva los cambios actuales de Restaurant y permanece cerrada por defecto: el programador de origen requiere la habilitación explícita en Railway y la identidad fija de Maran. El monitor se instala primero con su condición `if: false`; sólo se habilita tras comprobar el origen y retirar el antiguo envío SQL por correo.

Las horas y topes no cambian: copias a las 03:00 y 15:00 de Argentina, 64 MiB cifrados por copia automática, capacidad observada de 5 GiB, advertencia a 4 GiB, máximo tres intentos iniciados por día incluyendo manuales y ningún reintento automático. No se borran copias ni se cambian los locks existentes. Los avisos van a `Contacto@xeniapms.com` desde `respaldos@avisos.xeniapms.com`, sin adjuntos, hasta cuatro diarios entre origen y monitor.

Para la instalación real, la habilitación del monitor y sus direcciones se administran en `.github/workflows/maran-backup-monitor.yml`. Se usa configuración versionada en lugar de las variables del repositorio incluidas en la plantilla: el acceso de integración actual no permite administrarlas. El programa sigue exigiendo habilitación explícita, evento `schedule`, rama `main` e intento 1; no admite ejecución manual ni reejecuciones. El secreto continúa en el entorno `maran-backups`.

El cambio de correo antiguo se limita a `enabled: false` en `/api/admin/backup/config` mediante el administrador existente; conserva el destinatario anterior y deja intacta la programación privada de RRHH. La preparación verifica capacidad y configuración sin solicitar una copia extra. La primera copia se deja para su ventana programada.

El ensayo integrado detectó además una pérdida intermitente de la salida de procesos muy cortos: Node puede vaciar la salida de un hijo ya terminado antes de que abra el archivo cifrado. Se reproduce con una salida ficticia corta y con archivos vacíos en Node 20. La lectura se conecta inmediatamente a un búfer limitado de 64 KiB, manteniendo la contrapresión y los topes de componentes. No se ignoran errores de herramientas ni fallos de autenticación.

La reversión apaga `MARAN_OFFSITE_AUTOMATIC_ENABLED` en Maran y vuelve a `if: false` en el monitor, conservando copias, claves y locks. No reactiva por sí sola el antiguo adjunto que excedía el límite del proveedor.

Los costos y sus supuestos siguen en [la propuesta revisada](maran-dos-copias-y-avisos-20261210.md). La alerta de R2 de US$5 es informativa; el control de capacidad no constituye un tope monetario global.
