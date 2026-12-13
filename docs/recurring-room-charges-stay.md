# Cocheras y cargos por noche al modificar una estadía

El editor «Modificar estadía» guarda las fechas mediante el circuito de precios nocturnos. El recálculo de cargos recurrentes estaba únicamente en el endpoint anterior de edición de reservas y, para cargos antiguos, actualizaba `charges` sin actualizar su movimiento de folio. Además, el editor seguro de extras excluía los recurrentes antiguos. Esto dejaba la cochera con la cantidad anterior de noches y sin una acción de edición del mismo cargo.

El recálculo ahora se ejecuta en la transacción central de actualización de reserva, tanto para precios nocturnos como para reservas anteriores. Usa exclusivamente cargos activos con `is_recurring=true` y su `unit_amount`, nunca una coincidencia de nombre. Actualiza el mismo cargo, su descripción `(xN)`, el movimiento de folio y sus totales, manteniendo el precio por noche. Los cargos fijos se conservan. Los incluidos de Hospitalidad mantienen su origen y actualizan su cantidad cuando corresponde.

La vista previa de «Modificar estadía» informa también los cargos nocturnos afectados. Confirmar requiere la misma propuesta de extras revisada: si cambió el precio o el cargo desde esa revisión, se exige revisar de nuevo. El servidor vuelve a comprobar las condiciones dentro de la transacción. Un cargo facturado, transferido, con folio cerrado o con un origen incoherente bloquea toda la modificación con un aviso; las fechas no se guardan parcialmente y el fallo no se oculta.

Los cargos recurrentes de origen manual comprobable pueden editarse desde el lápiz existente. El importe total debe corresponder a las noches actuales y a un precio por noche con dos decimales. Se actualiza el precio nocturno conservando la recurrencia, el cargo y su folio; el motivo y los valores anteriores quedan registrados. No se modifica Caja, pagos ni comprobantes.

## Caso ya acortado

La publicación no modifica retroactivamente reservas del hotel. En una reserva que ya quedó en una noche con una cochera anterior `(x2)`, recepción podrá corregir el cargo original desde su lápiz si no tiene cobertura ni otras restricciones. Si además se cargó una cochera extra para intentar resolver el problema, hay que revisar si corresponde o fue un duplicado antes de anularla: no se borra ni se fusiona por el nombre o por el importe.

## Verificación

Pruebas con PostgreSQL descartable cubren acortar y extender por precios nocturnos, el endpoint anterior de fechas, edición de precio nocturno, movimiento/total del folio, cargos fijos del mismo concepto, protección de transferencias y facturas, folio incoherente y propuesta desactualizada. La suite aislada de extras conserva sus controles de edición/anulación y de historial fiscal; las pruebas de interfaz comprueban el PATCH al cargo existente sin crear otro.
