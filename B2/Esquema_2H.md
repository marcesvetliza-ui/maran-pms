# Tesorería a 90 días · bosquejo exclusivamente documental

Pregunta de Dirección: ¿qué día se perfora la reserva mínima de caja y qué pago o cobro explica el faltante?

Una fila por día civil y moneda, con saldo disponible conciliado de apertura por caja y banco, acreditaciones esperadas, pagos comprometidos, vencimientos, devoluciones y saldo de cierre. Cierre = apertura + cobros disponibles − egresos disponibles. Apertura siguiente = cierre previo. Mostrar saldo comprometido, escenario probable y escenario de demora sin sumarlos. No consolidar monedas sin cotización y fecha. Excluir fondos restringidos o mostrarlos por separado.

Maran suele cobrar al ingreso. En el presupuesto de caja asignar el saldo al check-in previsto solo como hipótesis. Restar señas y créditos aplicados. Si un operador liquida más tarde, mostrar valor disponible cuando acredita, con puente desde el importe bruto hasta el depósito neto. Una transferencia entre cuentas propias cambia la composición, no la caja consolidada. Un cobro imputado a cuenta corriente reduce la deuda, no genera un segundo ingreso. Una nota de crédito reduce saldo exigible y recién afecta caja si se devuelve. Proveedores se ubican por vencimiento y luego se sustituyen por el pago identificado.

Ejemplo ficticio en ARS. Saldo inicial $500.000 incluido un anticipo de $60.000. Estancia $240.000. El saldo de $180.000 llega el día 2; el día 1 vence $550.000. Hay un mínimo de −$50.000 en el día 1 y $130.000 al día 2, aunque el período termina positivo. Si se demora, continúa el faltante. No volver a sumar el anticipo.

Antes de implementar: definir liquidez mínima y fecha efectiva bancaria, conciliar movimientos internos por par, revisar duplicados y aplicaciones parciales E10–15, preservar hipótesis y fechas reales. Sin conectores ni autorización para leer saldos.
