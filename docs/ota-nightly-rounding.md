# Diferencias de un centavo en importes OTA

## Noches sin impuestos declarados

Algunos pedidos multinoches llegan con un total de habitación que difiere un
centavo de la suma de las tarifas diarias. Ejemplo: USD 81,48 + USD 81,48 y un
total explícito de USD 162,97, sin impuestos declarados. La validación anterior
lo clasificaba como `ROOM_TAX_TOTAL_REQUIRES_REVIEW` y bloqueaba la asignación.

La conciliación admite exclusivamente una diferencia de **+1 o −1 centavo por
habitación**, con al menos dos noches completas, total explícito positivo,
suma diaria positiva y sin impuestos declarados (lista vacía, ausente o null).
Esta regla sin impuestos no admite datos inválidos, una sola noche, una suma
diaria nula ni una diferencia mayor. La suma de habitaciones debe seguir coincidiendo
exactamente con el total de la reserva.

- El total original del canal se conserva. El centavo se aplica de manera
  determinista a la primera noche no nula, con descuento cero, para que el
  detalle interno sume exactamente ese total.
- El payload y su hash no se modifican. La vista de importes originales conserva
  las noches recibidas y muestra el ajuste separado, sin inventar un IVA o neto.
- La asignación muestra el ajuste y lo registra en la auditoría. La selección de
  categoría, habitación, capacidad y alcance mantiene sus validaciones.
- La conversión a pesos usa la cotización guardada y reparte centavos de forma
  exacta. Reintentar una asignación aplicada no crea otra reserva ni otro cargo.
- La diferencia no genera pagos, facturas ni un cargo adicional.

Después de publicar: abrir el detalle OTA, pulsar **Reintentar revisión** y luego
**Asignar al PMS**. Actualizar habitaciones sólo consulta disponibilidad; no
corrige el desglose monetario. Elegir la habitación y confirmar el motivo y las
advertencias que correspondan. No hace falta volver a cargar la reserva en el
canal ni editar su total para resolver este caso.

## Neto e IVA explícitos: ajuste de un centavo hacia abajo

También se contempla el caso recibido de Booking: tarifa neta USD 74,18, IVA explícito no incluido USD 15,58 y total USD 89,75. El neto y el IVA suman USD 89,76; se conserva cada importe original y se registra un ajuste de **-USD 0,01**. La distribución por noche y la conversión a pesos se calculan sobre el total del canal, sin crear descuentos ni cambiar el IVA recibido.

Esta excepción exige fechas completas, total explícito de la habitación, neto positivo, IVA positivo con tipo reconocido, marcado no incluido y en la misma moneda (o sin moneda propia). Todos los impuestos deben ser IVA. Solo admite exactamente un centavo hacia abajo; diferencias mayores, hacia arriba, impuestos incluidos o mezclados, monedas distintas y datos incompletos siguen sujetos a la validación habitual.

La bandeja muestra neto, IVA, ajuste y total tanto en el resumen como por habitación. La asignación muestra el ajuste antes de confirmar y lo conserva en la auditoría. La revisión original y su hash permanecen intactos; reintentar y confirmar repetidamente no duplica la reserva, pagos ni comprobantes. Para una revisión pendiente se usa **Reintentar revisión** y luego la asignación habitual, manteniendo la elección de habitación y cotización a cargo de recepción.
