# Saldos y comprobantes pendientes de Cuenta Corriente

El saldo de la cuenta de una empresa se calcula sumando los cargos y restando los pagos del mismo historial visible. Los movimientos archivados en el control de ventas no se incorporan al saldo activo. Se conserva el historial original; no se borran ni se reactivan registros archivados para corregir una visualización.

**Registrar pago** muestra únicamente cargos con saldo pendiente: importe del cargo menos sus aplicaciones de pago vigentes. Un comprobante totalmente cubierto queda marcado **Pagado** en el historial y no se ofrece para volver a pagarlo. Los pendientes muestran el número de factura y el contexto de la reserva cuando hay un vínculo verificable. La información se utiliza sólo para mostrar referencias, sin alterar sus identificadores contables.

Consultar los pendientes no crea cargos desde las reservas de la empresa. La asociación de una reserva a una empresa no constituye por sí sola un traslado de deuda a Cuenta Corriente. Los cargos deben provenir de la operación que registra ese traslado o cargo; abrir un formulario no realiza movimientos económicos.

Al seleccionar varios pendientes, el formulario actualiza el importe sugerido con la suma seleccionada. Los importes continúan siendo editables y las retenciones reducen el dinero a cobrar sin reducir la cancelación total. Las validaciones de pago, los recibos, los permisos y los movimientos de Caja conservan sus mecanismos actuales.

Si un pago quedó aplicado a comprobantes distintos de los que correspondían, se debe revisar mediante **Corregir facturas aplicadas**, con el permiso y motivo que ya requiere esa acción. La consulta de pendientes no reasigna pagos automáticamente.

No se requieren migraciones ni ajustes de importes existentes. La corrección es del cálculo y la presentación de la cuenta, más la eliminación de escrituras implícitas al consultar pendientes.
