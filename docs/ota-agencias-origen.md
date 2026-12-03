# Agencias de origen de reservas OTA

En **Canales OTAs → Configuración y mapeos → Vincular habitaciones** aparece **Agencia de origen de cada canal**. Un usuario con el permiso existente de configuración de OTAs puede vincular Booking.com, Despegar u otro canal recibido con una ficha activa de Agencias. No se crean fichas ni datos fiscales automáticamente.

La agencia comercial se guarda al asignar la reserva al PMS, en los datos operativos recibidos del canal. Recepción ve **Origen: Agencia de viajes** y la agencia/canal tanto en el detalle OTA como en la reserva. Si todavía falta vincular una ficha, el canal queda identificado y la asignación continúa normalmente.

La identificación técnica sigue siendo OTA y conserva la referencia externa y los vínculos de Channex. Las modificaciones, cancelaciones, colores y procesos de sincronización continúan usando esos datos.

## Separación de origen y responsable del pago

La agencia de origen se guarda en `otaRoomDetails.agencyOrigin`. No se copia a `reservation.agencyId`, que interviene en decisiones de facturación y cuenta corriente. Por ejemplo, una reserva llegada de Booking.com puede ser pagada y facturada al huésped o a su empresa. El origen comercial no decide a quién se carga la deuda.

El informe de producción de Agencias usa la agencia comercial cuando está registrada; las reservas anteriores sin ese dato mantienen su atribución existente. Un canal pendiente de vincular no toma como origen una agencia elegida exclusivamente como responsable del pago. Los informes no crean movimientos ni modifican porcentajes de comisión.

Los cambios de correspondencia se auditan y se aplican a próximas asignaciones. Las reservas ya asignadas conservan la identificación comercial guardada, incluso después de modificar la correspondencia o recibir una cancelación. Esta entrega no reclasifica reservas históricas ni altera importes, tarifas, cobros, comprobantes o saldos.
