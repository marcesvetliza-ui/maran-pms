# Transferir cocheras seleccionadas desde Prefactura

En Prefactura, marcá una o más unidades de cochera y elegí **Transferir a otra hab.**. La confirmación muestra únicamente los cargos seleccionados, sus importes y el total. Elegí una habitación alojada y confirmá. Para cambiar las unidades, usá **Volver a seleccionar**.

Una cochera de $7.500 transfiere $7.500; las dos unidades de un cargo de $15.000 transfieren $15.000. El alojamiento, su facturación y los cobros se conservan en la reserva original. La transferencia no genera ni traslada pagos o movimientos de caja.

## Registro y controles

El circuito de selección exacta admite extras manuales de categorías `otros` y `minibar`. Los otros circuitos de transferencia siguen disponibles por la pantalla anterior. Ambas reservas deben estar alojadas y con folios abiertos.

La operación conserva el cargo original y registra en `charges.billing_transfers` qué unidades cambiaron de cuenta. En origen agrega un ajuste negativo y en destino crea un cargo por cada unidad, con sus movimientos de folio. No mueve servicios de Hospitality, ni cambia cantidades, importes originales o precios recurrentes. Los cargos con unidades transferidas conservan su precio comprometido ante cambios posteriores de estadía.

Las unidades trasladadas siguen visibles como historial en origen, sin ofrecerse para facturar o transferir nuevamente. Un documento fiscal o pendiente sobre la unidad impide moverla; una factura de alojamiento o de otra unidad no lo impide. Los circuitos anteriores no pueden mover ni revertir por importe un cargo que ya tiene distribución por unidad.

Todo se confirma en una transacción con bloqueo de ambas cuentas y una clave de solicitud. Repetir la misma solicitud devuelve el resultado confirmado; dos solicitudes que incluyen la misma unidad no la duplican. Un cambio en las unidades o sus importes exige actualizar Prefactura. Los metadatos de distribución son de escritura exclusiva del servidor.

## Verificación

Pruebas de pantalla con selección de una o dos unidades, actualización en segundo plano y respuesta perdida. Pruebas PostgreSQL con alojamiento ya facturado, cobros históricos, concurrencia, repetición, historial fiscal por unidad, rechazo de selecciones obsoletas en facturación y rollback ante fallo de destino. No se transfirieron cargos reales para verificar esta corrección.
