# Revisión aislada de recuperación de la central
Perfil revisado: Xenia Control en 04c58427d484a8d48de59148f49c1fe9e57dd6e1, 19 tablas y migraciones de clientes 1 a 6.

El ejecutor usa conexiones de origen con default_transaction_read_only=on, una captura MVCC exportada y TLS en la red privada. Sólo crea y modifica una instancia PostgreSQL temporal dentro de su propio contenedor, enlazada a 127.0.0.1. No tiene dominio ni volumen persistente; timeout de 300 segundos y restart NEVER.

El catálogo y los seis digests de migraciones deben coincidir exactamente antes del pg_dump. Se retienen 15 tablas y se excluyen los datos de sessions, pms_leases, pms_grants y recovery_state. Se comparan hashes por fila, cantidades, columnas, restricciones, índices y triggers con el mismo snapshot. El destino restaurado deshabilita identidades, instalaciones y puntos de traspaso, comprueba los bloqueos de escritura y evita que las observaciones importadas puedan representar al runtime nuevo.

El script recibe únicamente XENIA_RECOVERY_TEST_SOURCE_HOST, XENIA_RECOVERY_TEST_SOURCE_USER, XENIA_RECOVERY_TEST_SOURCE_DATABASE y XENIA_RECOVERY_TEST_SOURCE_PASSWORD, mediante referencias al servicio xenia-control-db. No imprime sus valores ni acepta credenciales de propietario, otra base o Railway. Exige el proyecto, entorno, nombre temporal y autorización literales de su guardia.

La imagen mínima fija PostgreSQL 18.7 por digest, ejecuta como postgres sin privilegios y no instala paquetes. Al terminar elimina la base interna de revisión, los archivos y su instancia PostgreSQL. La limpieza del recurso temporal de Railway debe verificarse por separado después de conservar el resultado en el registro privado.

Las pruebas locales acreditan 12 casos de recuperación completa con datos ficticios en PostgreSQL 18.7, incluido navegador, y 8 casos de la entrada Bash. Las señales de supervisión y operaciones están pobladas y son actuales antes de respaldar: se comprueba su conservación y que no se presenten como vigentes después de restaurar. Se rechaza un reporte con fecha nueva pero runtime antiguo; sólo un reporte del runtime recuperado vuelve a mostrar actividad actual.

La prueba real conserva applicationVerified=false y nativeSnapshotRestored=false. Una captura lógica contemporánea de la base activa no acredita la restauración de una snapshot nativa, una copia externa previa, ni la activación funcional de la aplicación de producción. El ensayo funcional local usa exclusivamente bases y credenciales ficticias.
