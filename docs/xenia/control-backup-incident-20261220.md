# Incidente de copias y correos repetidos — 20/12/2026

La central se publicó en una revisión nueva mientras el ejecutor de copias siguió fijado a una revisión anterior. El ejecutor exige que su revisión compilada coincida con la central viva para evitar respaldar con un serializador incompatible. La copia del 20/12 a las 06:00 UTC se detuvo con source_not_verified; la última copia cifrada verificada observada era la del 19/12 a las 18:00 UTC.

El supervisor también valida una revisión explícita de la central. Detectó source_unavailable y entregó el aviso al operador, pero su CLI terminaba con código 1 por haber detectado el problema. Railway interpretaba cada comprobación de diez minutos como otra caída y enviaba su propio correo. El proveedor del aviso del supervisor ya recibe una clave de idempotencia estable por identidad central y ventana de doce horas.

## Corrección del supervisor

Una comprobación que detecta un incidente y consigue entregar su aviso termina con código 0. Conserva state, sourceMatches=false y needsNotice=true: no convierte el respaldo en sano. Un fallo de ejecución/configuración o un incidente cuyo aviso falla o está desactivado conserva código 1 para mantener Railway como canal de respaldo.

Se mantienen los controles de identidad, instancia, revisión, destino, ventana y lectura SQL obligatoria. No se cambia el destinatario, su huella permitida ni la clave de idempotencia; no se agregan escrituras de base ni claves de almacenamiento al supervisor.

## Recuperar las copias

No sustituir una validación fallida por un valor permisivo ni forzar el SHA del ejecutor antiguo. Comprobar el código y la compatibilidad en PostgreSQL descartable y publicar en el servicio de copias exactamente la revisión compatible de la central, conservando sus claves y destino. Comprobar una nueva copia cargada, descargada, autenticada y validada antes de declarar la recuperación.

## Cierre de cada publicación central

1. Registrar la revisión publicada de la central y la copia anterior disponible.
2. Validar el ejecutor de copias de esa revisión con el esquema y la custodia correspondientes.
3. Alinear el servicio de copias a esa revisión sin cambiar claves, identidad ni destino.
4. Actualizar la revisión esperada por el supervisor únicamente a la revisión comprobada.
5. Verificar una copia nueva y una comprobación del supervisor con estado current, sourceMatches=true y sin aviso pendiente. El código de salida por sí solo no acredita la salud de las copias.
6. Registrar los despliegues, resultado y alcance de la comprobación en el documento maestro. No cerrar la publicación sólo con la salud de la aplicación o el acceso al PMS.

Las pruebas y correcciones preparadas se registran por separado de su aplicación en Railway. La confirmación de recepción y la conservación de copias no se reemplazan por un despliegue exitoso.
