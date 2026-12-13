# Early check-in con importe en el folio

El alta de early estaba en los endpoints de reservas: creaban un cargo sin su movimiento de folio y la edición exigía que antes estuviera desactivado. Pasar un early ya marcado de cortesía a pago, o guardar el importe acordado sin cargo, no lo materializaba. El check-in además podía proyectar el early como alojamiento sin vincularlo al cargo.

El almacenamiento ahora guarda reserva, cargo, movimiento de folio e historial en una sola transacción. Se ejecuta al crear una reserva con early pago, al guardar explícitamente su importe o al pasar al estado de check-in. Las solicitudes operativas de horario o bandera, incluido el web check-in, no crean dinero. El alojamiento conserva su total: un early de $68.000 sobre $136.000 de alojamiento da $204.000 en el folio, con un extra separado.

Los reintentos se serializan con los bloqueos financieros y de reserva. Se conserva un cargo existente del mismo importe; se agrega únicamente su proyección faltante si puede comprobarse el origen. Una proyección histórica identificada como alojamiento se conserva sin duplicarla. Los cargos anulados no se restauran al guardar los mismos datos.

Para cambiar el precio de un early que ya tiene cargo se usa su lápiz en el Folio, con los controles de origen y facturación existentes. Duplicados, transferencias, folios cerrados, movimientos sin cargo e historial fiscal sin detalle suficiente requieren revisión y bloquean el guardado completo. El adicional nuevo admite alojamiento ya facturado si el historial identifica que esa factura corresponde al alojamiento. No se modifican facturas, pagos ni Caja.

La publicación no recorre ni modifica reservas reales. Para un caso ya guardado con early pago pero sin cargo, recepción puede revisar el importe y guardar Editar reserva; se registra una sola vez si el origen y el folio lo permiten. No hay que agregar otra noche ni un consumo manual para intentar compensarlo.

Pruebas con PostgreSQL descartable cubren el caso $136.000 + $68.000, alta, cortesía a pago, reintentos concurrentes, check-in repetido, proyecciones históricas, anulación intencional, corrección desde Folio, facturación anterior, bloqueos y rollback de auditoría. La interfaz comprueba el total y el importe sugerido para el cobro.
