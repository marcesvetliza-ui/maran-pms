# Anulación de cargos de reserva por Jefatura y Comercial

Jefatura de Recepción (`jefe_recepcion`) y Comercial (`comercial`) pueden anular cargos no facturados del folio de una reserva, incluidas cocheras fijas y por noche. La acción está disponible en el detalle de reserva y en Prefactura. Se conserva la elegibilidad de cada origen; no convierte un movimiento desconocido en un cargo anulable.

Se pide motivo obligatorio y se comprueba en el servidor la sesión, el origen, el importe y la descripción revisados, la apertura del folio y el historial fiscal. La operación conserva el cargo como anulado, registra usuario real, fecha y motivo y aplica una sola reversión al folio. No elimina el registro. Un fallo al guardar la auditoría revierte toda la anulación.

Los cargos facturados, con historial fiscal ambiguo, transferencias o incoherencias siguen sujetos a sus controles. La facturación parcial de la reserva no bloquea por sí sola un cargo independiente sin factura: se comprueba el origen del cargo concreto. Restaurante y SPA conservan el circuito de anulación de la imputación a habitación y sus protecciones; los pedidos, servicios, pagos, stock y Caja se mantienen.

La ampliación se limita a anular cargos de reservas. La interfaz separa la anulación del permiso de transferir cargos, y los cargos ajenos a reservas conservan el acceso anterior. No se agregan permisos de pagos, documentos fiscales ni otras operaciones del motor financiero. Las restricciones actuales de edición de Comercial se conservan.

La publicación habilita la acción; no anula automáticamente ninguna cochera del hotel. Recepción debe elegir el cargo que corresponda y registrar su motivo. Las pruebas usan únicamente datos sintéticos, incluyendo un caso con una cochera facturada de $7.500 y otra pendiente de $15.000.
