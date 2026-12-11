# Comprobantes de cierre de Restaurant

Con la impresión de Restaurant habilitada, cada cierre de operación genera un comprobante no fiscal en Barra: cierre completo, cobro por artículos o cobro de una parte. Incluye también operaciones con consumo interno, voucher de regalo, Pedidos Ya, cargo a habitación, cuenta corriente, importe cero o una selección de factura A/B/C.

El comprobante incluye mesa, sector, mozo, hora, productos, cantidades, importes, subtotal del detalle, descuento y anticipos aplicados cuando corresponden, importe de esta operación, formas de cierre con sus importes, cliente y observaciones disponibles. Si se cobra una parte de un importe, el detalle completo de la mesa se identifica como referencia sin prorratear; el total y el medio corresponden sólo a esa parte. Por artículos se incluyen sólo las filas seleccionadas, con sus cantidades.

Los tipos fiscales generan también este comprobante operativo, marcado NO FISCAL y NO VÁLIDO COMO FACTURA. El tipo de cierre no acredita una autorización fiscal: el estado de la factura sigue consultándose en su circuito habitual.

La cola se escribe en la misma transacción del cierre, con una clave estable por operación. El movimiento de Caja conserva su clasificación y la emisión fiscal mantiene su circuito posterior al commit. Los pagos combinados tienen un único comprobante con todos sus medios, sin multiplicar tickets por movimiento de Caja. Los reintentos de operaciones cerradas no generan otro comprobante. La actualización no crea impresiones retroactivas ni cambia los datos de cierres anteriores.

El conector de Windows existente recibe el texto renderizado desde el PMS; esta mejora no requiere reinstalarlo ni volver a vincular la PC. La aceptación por Windows no equivale a confirmar papel: se verifica físicamente cada destino y una repetición manual conserva el circuito de COPIA con motivo.

## Márgenes y terminación del ticket

Se reservan márgenes laterales dentro de las 40 columnas y se parte el texto largo sin salir del ancho disponible. La hora se imprime en formato de 24 horas. La referencia del pie se reduce a 12 caracteres; el identificador completo se conserva en el monitor. Cada envío restablece alineación a izquierda y tamaño normal, termina todas sus líneas, avanza seis líneas para presentar el pie y solicita avance hasta la posición de corte antes de cortar. No se imprime texto después del corte. Esto requiere comprobar físicamente un par de tickets consecutivos por impresora: el pie debe quedar en el mismo papel y no reaparecer en el siguiente.
