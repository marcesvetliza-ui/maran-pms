# Recuperación de intentos en eventos de Restaurant

Un envío cuya respuesta se perdió conserva su identificador y todos sus datos en la sesión del navegador del mismo usuario. La actualización importa el registro que guardaba la versión anterior; no borra ni vuelve a ejecutar ese envío al cargar la pantalla.

- **Consultar resultado** es una consulta autenticada y de solo lectura. Si el anticipo ya se registró, recupera su resultado y el estado actual del comprobante sin crear otro cobro ni emitir una factura.
- **Recuperar para revisar** espera a que termine cualquier solicitud original. Si ya quedó registrada, recupera ese resultado. Si no se guardó, invalida su identificador, conserva el contenido como borrador y permite abrir el formulario sin ejecutarlo.
- **Reintentar envío original** es una acción explícita: usa el mismo identificador y los mismos datos. El servidor devuelve el resultado existente o registra la operación una sola vez.
- Se pueden consultar y editar reservas mientras quedan intentos pendientes. Un pendiente de una reserva no impide cobrar en otra; la cola conserva ambos si también se pierde la segunda respuesta.
- Antes de un nuevo movimiento financiero de la misma reserva se consulta el intento anterior. Si ya se guardó, se actualiza el saldo y se conserva el formulario nuevo para revisión, sin enviarlo automáticamente. Si no se guardó, se cierra el envío viejo y se conservan sus datos antes de procesar el nuevo.
- Los borradores recuperados conservan el importe, el medio, las observaciones y los demás campos originales. Recuperar un formulario no lo envía; se elimina el borrador después de guardar correctamente o de elegir explícitamente descartarlo.

Los resultados solo pueden consultarse por el usuario del intento. Los registros antiguos se verifican contra su auditoría transaccional. Los nuevos guardan además su actor. El cierre de un intento ausente conserva una marca que rechaza solicitudes demoradas; nunca revierte ni borra un anticipo ya registrado.

Validación: pruebas de interfaz de respuestas perdidas, recuperación desde la versión anterior, formularios y cola tras una recarga, edición y cobro en otras reservas, error de comprobante posterior al cobro, y PostgreSQL real con consulta sin efectos financieros, protección entre usuarios, solicitudes en vuelo y rechazo de un envío viejo después de recuperarlo. Se conserva el circuito actual de Caja y comprobantes.
