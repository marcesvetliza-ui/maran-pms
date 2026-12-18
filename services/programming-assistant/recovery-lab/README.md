# Ensayo funcional aislado del asistente

Ejecutor separado; no modifica ni publica el asistente original. Descarga exclusivamente mediante GET el objeto explícito y su recibo firmado, autentica y descifra la copia y crea un clúster PostgreSQL 18 sólo con socket Unix. No recibe una conexión a producción, el secreto compartido anterior ni claves de proveedores.

Primero comprueba la restauración, los datos y el rechazo de arranque con `support_recovery_hold`. La autorización del ensayo permite retirar ese marcador **únicamente en la copia local descartable**. Los avisos anteriores permanecen retenidos y los trabajos anteriores en cola se pasan a fallidos, con motivo de recuperación. No existe activación productiva ni traspaso automático acreditado por este procedimiento.

La aplicación se ejecuta en un hijo sin credenciales R2, con un secreto nuevo y sockets permitidos sólo hacia su PostgreSQL y su HTTP de loopback. Se prueba salud, autenticación, historial, alta y seguimiento de un caso ficticio, reintentos, cierre, separación de usuarios, lectura de consumo y rechazo de presupuesto y análisis pago. Los registros importados se comparan por hashes después de la preparación. La configuración no proporciona proveedor, correo ni motor oficial con acceso pago: no acredita respuestas de IA, calidad del modelo ni el runtime oficial del agente.

No se escriben capturas, trazas ni datos privados en registros. Los errores del hijo se reducen a códigos fijos. El proceso retira bases y archivos; el operador retira el servicio Railway temporal después de conservar la evidencia. La barrera de sockets es un control del ejecutor, no aislamiento de red del kernel.

Pruebas locales, sin URL de base externa: `RECOVERY_LAB_PG_BIN=/ruta/a/pg18 npm test`. La imagen sólo ejecuta con la identidad exacta de proyecto, entorno y servicio temporal, y con `RECOVERY_LAB_CONFIRM=ISOLATED_ASSISTANT_FUNCTIONAL_ONLY`. Nunca usar las variables del servicio en uso como entorno de este ejecutor; suministrar únicamente las referencias R2 necesarias.
