# Ensayo: guía revisada y detalle OTA

Esta entrega incorpora la corrección del asistente de la PR 380 y el ajuste visual de la PR 378 de Maran. El detalle OTA conserva responsable de cobro, modalidad, liquidación, referencia e importes, y oculta la etiqueta de instrumento de pago. Los tres archivos de este ajuste son idénticos a los de Maran 5bc971610744111f1650fa579c99411844418327; sus bases se comprobaron iguales en ambos productos antes de trasladarlos.

No hay cambios de modelo de datos, migraciones nuevas, importaciones de datos ni habilitación de proveedores. Se conservan marca, parámetros y credenciales propios de cada propiedad. El nuevo informe comercial incorporado por otra entrega de Maran todavía necesita su integración y aceptación específica en los perfiles de Xenia; esta entrega no acredita paridad total.

La guía de uso se revisa independientemente, comparte el límite y el mismo intento de consumo, y no ejecuta operaciones. La aceptación real previa sigue fallida; las pruebas con proveedor simulado no sustituyen una nueva prueba con el proveedor real. El límite diario de USD 0,25 se conserva y no se repiten consultas pagadas con saldo insuficiente.

La publicación debe mantener la misma revisión en PMS, asistente y la identidad esperada de su ejecutor de copias. La supervisión debe quedar activa al finalizar y reconocer una copia de la revisión publicada, sin generar avisos durante el cambio controlado. Las referencias de claves, bases y almacenamiento se conservan.

Protección previa: existe una copia nativa del asistente del 20/12 a las 14:46 UTC y se prepara otro punto antes de publicar. El PMS conserva su copia programada del 19/12 a las 22:29 UTC y sus diez puntos manuales. Railway rechazó añadir un punto manual del PMS por la cuota de diez; no se borró ninguna copia. Esta entrega permite volver al software anterior sin revertir el volumen porque el esquema no cambia.

La recuperación nativa aislada del asistente sigue pendiente de una restauración hacia un servicio nuevo. La conexión disponible sólo permite sustituir el volumen original y PITR está desactivado; no se altera esa base para simular el resultado.
