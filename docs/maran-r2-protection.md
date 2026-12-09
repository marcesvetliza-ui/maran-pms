# Comprobación de Bucket Locks para Maran

El propietario retomó la configuración de respaldos tras agregar los DNS de Resend. Esta comprobación verifica el comportamiento efectivo del bucket usando los secretos ya probados del entorno `maran-backups`; no supone que la regla se haya guardado correctamente.

La prueba crea un único objeto ficticio cifrado de menos de 1 KB bajo `backups/_protection-checks/<UUID>.bin`, con nombre irrepetible y escritura condicional. Intenta sobrescribir y borrar **ese mismo objeto**; sólo acepta como bloqueo un HTTP 409 con `ObjectLockedByBucketPolicy`. Finalmente descarga el objeto para comprobar que conserva el contenido original. Un 403, un 409 genérico o una respuesta condicional 412 no acreditan retención.

Máximo cuatro solicitudes, sin reintentos, cambios de reglas, borrados de prefijos o acceso a datos operativos. Endpoint y bucket fijos; tiempo máximo por solicitud 15 s; límites de descarga. La clave efímera del objeto ficticio no se conserva y no se usa para respaldos reales. No se imprime ninguna credencial, cabecera, firma o respuesta sin filtrar.

Si el bloqueo funciona, el marcador ficticio quedará almacenado durante la retención aplicable (la regla propuesta es de 14 días). Se registra su ruta para una limpieza futura revisada, sin quitar ni sortear el bloqueo. Se ocupa menos de 1 KB más las operaciones de prueba; la facturación sigue el consumo y franquicia compartida de la cuenta R2. No se presupone un tope duro por tener una alerta.

Se ejecuta sólo en la rama `test/maran-r2-protection-20261209`, sin merge a `main` ni despliegue del PMS. El workflow declara `environment: maran-backups`; no recibe conexiones PostgreSQL ni archivos de Maran. No se habilita un cron o un respaldo operativo.

Controles offline: `node --test script/maran-r2-connection.test.mjs script/maran-r2-protection.test.mjs`.

Un resultado aprobado demuestra bloqueo de esas dos mutaciones y conservación del contenido en el momento de la prueba. **No comprueba por API la duración exacta de la regla**, su irrevocabilidad ante un administrador ni la recuperabilidad de Maran. La regla de 14 días debe contrastarse con la pantalla del proveedor antes de activar copias reales.
