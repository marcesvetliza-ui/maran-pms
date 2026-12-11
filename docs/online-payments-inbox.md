# Pagos online en Administración

Administración → Pagos online (`/admin/online-payments`) reúne **Movimientos** y **Configuración**. El acceso anterior de Configuración enlaza a esta pantalla. Movimientos exige su permiso de lectura y Configuración conserva la exclusividad del administrador; leer la bandeja no autoriza conectar una cuenta ni registrar pagos.

La bandeja consulta únicamente las tablas locales de enlaces, comprobaciones del proveedor, reservas, huéspedes y cobros. No consulta la billetera, no crea enlaces y no encola ni registra pagos al entrar, filtrar, paginar o actualizar. Los enlaces sin pago también aparecen. Cada pago informado ocupa una fila propia; varios intentos de un enlace no multiplican el importe registrado.

Los filtros incluyen fechas, huésped/reserva/ID, estado de Mercado Pago y registro en PMS. Las fechas usan el día inclusivo de Argentina: aprobación cuando existe; creación del enlace en los demás casos. La página contiene hasta 25 filas. Un único SELECT calcula página, cantidad y totales sobre la misma instantánea y todos los resultados filtrados. Los caracteres `%`, `_` y `\` se buscan literalmente.

El total registrado suma los cobros existentes y excluye anulados. Un pago devuelto o en revisión puede conservar su asiento original: se presenta el estado de Mercado Pago separado del registro local. No es un saldo de billetera ni un neto de comisiones o devoluciones. Un fallo de lectura se presenta como error, nunca como cero movimientos.

## Recuperar la confirmación de un pago existente

En Reserva → Folio → Enlace de pago, cada enlace incluye «Ya pagó y todavía no aparece». El operador puede ingresar el **ID numérico del pago de Mercado Pago** y pulsar «Consultar por ID del pago». No debe utilizar el código de reserva, una referencia bancaria o un número de autorización de tarjeta.

Esta acción consulta el pago con la configuración original del enlace y exige que su referencia coincida con ese enlace antes de cualquier registro. Después utiliza la validación existente de cuenta receptora, modo real, moneda, importe, aprobación, orden/preferencia y reserva activa. Sólo un pago válido se registra mediante el escritor existente, con sus controles de concurrencia e idempotencia. No crea preferencias ni cobra otra vez. Los pagos pendientes no se acreditan; una revisión previa no se libera automáticamente.

Un HTTP 403 al buscar pagos se informa como falta de autorización de esa consulta, separado de un HTTP 401 de credenciales. La consulta individual puede usarse con el ID del comprobante; también está sujeta a la autorización del proveedor y no evita sus controles.

La verificación local usa Mercado Pago simulado y PostgreSQL descartable. El smoke productivo consulta la bandeja y verifica el rechazo de acceso anónimo sin imprimir datos de pagos, modificar credenciales ni crear cobros. La aceptación con el proveedor real requiere comprobar su respuesta y el registro único del pago existente.
