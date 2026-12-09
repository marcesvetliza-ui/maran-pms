# Entrega del comprobante del turno SPA

Al confirmar una factura de una cuenta SPA, la entrega comienza después de que la operación queda aplicada y vinculada. Se descarga el PDF fiscal existente y se abre la comanda térmica en el mismo formato del botón **Reimprimir comanda** del turno: dos copias de 80 mm, cliente y establecimiento. La impresión de entrega se identifica como **DOCUMENTO NO FISCAL**, referencia el comprobante y usa su total emitido, incluidos los descuentos.

El voucher SPA sigue el mismo circuito de entrega, identificando su PDF como voucher no fiscal. La implementación también cubre el diálogo fiscal anterior de cuentas SPA, después de vincular la factura al folio. No afecta comprobantes de otras áreas ni cargas a habitación.

La ventana se reserva durante el clic de confirmación para evitar el bloqueo de ventanas después de esperar la autorización. Si el resultado fiscal permanece pendiente, se cierra sin imprimir. Montar la pantalla, consultar el historial o refrescar datos no inicia entregas. Una respuesta aplicada repetida en el mismo flujo no vuelve a descargar ni imprimir automáticamente.

La descarga y la impresión tienen recuperaciones independientes. Los botones de entrega y el aviso de error reutilizan el comprobante existente mediante GET; no vuelven a emitir, cobrar ni mover stock. La ventana de comanda también conserva accesos a descargar el PDF y volver a imprimir.

Se usa el diálogo nativo de impresión del navegador; en la PC del SPA se elige **Maran_Spa**. El navegador controla la ubicación de descarga y no informa si el operador imprimió o canceló. Esta función no requiere el servicio local de Restaurant en el puerto 8080 ni cambia la impresora predeterminada.

Validación automatizada: operaciones pendientes y recuperación, consulta histórica sin efectos de entrega, datos del folio, copia escapada contra HTML, total fiscal, PDF y ventana bloqueados con recuperación independiente, voucher no fiscal. La prueba en navegador usa datos sintéticos y no realiza emisiones ni cobros reales.
