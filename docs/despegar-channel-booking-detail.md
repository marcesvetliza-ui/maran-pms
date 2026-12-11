# Datos de Despegar en el detalle OTA

En **Canales OTAs → Reservas recibidas → Ver detalle**, las referencias, el pago informado, los importes originales y las habitaciones solicitadas se consultan antes o después de asignar al PMS.

- El ID/referencia del canal y el PNR se muestran por separado. El PNR requiere `attributes.pnr` o `attributes.meta.pnr`; no se deduce de otros identificadores.
- **Forma de pago de la reserva** admite Prepago o pago en el alojamiento cuando el origen lo declara explícitamente en `payment_type` o `meta.payment_type`.
- **Pago al alojamiento** usa exclusivamente `payment_to_hotel` o `payment_to_property`, en attributes o meta. Los valores admitidos son Cuenta corriente/current_account, bank_transfer, virtual_card o cash. No se deduce del responsable del cobro (`payment_collect`).
- El instrumento informado (tarjeta, transferencia, efectivo o tarjeta virtual) y el responsable del cobro se muestran aparte. Es información del canal; el saldo y los pagos registrados se consultan en el folio.
- **Tarifa neta, impuestos y total** conservan la moneda original. El desglose se presenta únicamente cuando los importes declarados de las habitaciones, los días y los impuestos concilian al centavo con el total. No se deduce una alícuota ni se suma un impuesto otra vez cuando ya forma parte del precio diario final. Los ceros requieren datos explícitos; un impuesto ausente queda sin informar.
- Las habitaciones solicitadas muestran categoría, descripción original, ocupación, huéspedes, pedido de camas, plan de comida y plan tarifario cuando están disponibles. El plan de comida debe venir en `meal_plan`, en la habitación o su meta; no se deduce del nombre comercial de una tarifa. Los importes por habitación se vinculan por identidad remota única y el detalle diario conserva las tarifas recibidas.

La vista utiliza las revisiones almacenadas. Los campos ausentes quedan como No informado / No disponible en los datos consultados. Admitir un campo opcional no prueba que la conexión de Despegar lo transmita. La consulta del JSON real sigue siendo necesaria si falta un dato de la extranet; la captura no se usa para completar reservas automáticamente.

En una cancelación mínima, se consulta la revisión anterior de la misma conexión, propiedad y reserva, anterior al evento consultado. Los datos de otra reserva o una revisión futura no se usan como respaldo. Se mantienen los permisos de lectura y la auditoría del detalle. No se exponen garantías, números de tarjeta ni el mensaje privado completo.

La publicación no reasigna habitaciones, no reprocesa reservas existentes, no modifica la cotización guardada ni registra cobros. Los pedidos de camas se muestran por habitación sin reemplazar la preparación confirmada por recepción.

Validación: pruebas de proyección y conciliación exacta de importes; pruebas de permisos, consulta auditada y revisión histórica; pruebas PostgreSQL de recepción/asignación y conservación de importes, pagos y preparación local; interfaz con datos sintéticos.
