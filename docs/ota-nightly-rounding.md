# Diferencia de un centavo entre noches y total OTA

Algunos pedidos multinoches llegan con un total de habitación que difiere un
centavo de la suma de las tarifas diarias. Ejemplo: USD 81,48 + USD 81,48 y un
total explícito de USD 162,97, sin impuestos declarados. La validación anterior
lo clasificaba como `ROOM_TAX_TOTAL_REQUIRES_REVIEW` y bloqueaba la asignación.

La conciliación admite exclusivamente una diferencia de **+1 o −1 centavo por
habitación**, con al menos dos noches completas, total explícito positivo,
suma diaria positiva y sin impuestos declarados (lista vacía, ausente o null).
Si hay impuestos, datos inválidos, una sola noche, una suma diaria nula o una diferencia
mayor, se conserva la revisión. La suma de habitaciones debe seguir coincidiendo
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
