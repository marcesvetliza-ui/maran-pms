# Correos y gestión de reservas web

En **Motor de reservas → Configuración → Correo y cancelaciones del motor**:

1. Elegir el correo del hotel que recibirá las solicitudes, confirmaciones y cancelaciones. Inicialmente es **reservas@maran.com.ar**.
2. Activar o desactivar los avisos a Reservas y al huésped por separado. Se usa el proveedor y remitente de la configuración general de correo del PMS; debe estar habilitado.
3. Elegir la política del enlace: **solicitar a Reservas** (valor inicial) o **cancelar directamente cuando no tenga movimientos**.
4. Consultar los últimos avisos. «Enviado» significa aceptado por el proveedor, sin garantizar llegada a bandeja de entrada. Los avisos fallidos u omitidos permiten reintento explícito; los inciertos requieren verificar el envío antes de cualquier reenvío.

Al completar el motor, la pantalla dice **Solicitud recibida** porque la reserva queda pendiente de confirmación del hotel. Muestra el código y un enlace personal para consultar el estado y gestionar su cancelación. El mismo enlace se incluye en los correos al huésped. Abrirlo no cancela nada: se exige motivo y confirmación expresa. El enlace vence después de la fecha de salida; no expone DNI ni permite buscar otras reservas.

En modo solicitud la reserva sigue vigente y mantiene su disponibilidad ocupada hasta que el hotel la anule desde el PMS. El motivo queda en el historial del motor y en el aviso a Reservas. Asignar o confirmar la reserva no resuelve un pedido de cancelación pendiente. La anulación sí lo resuelve.

La cancelación directa sólo se admite para una reserva nativa del motor pendiente, tentativa, confirmada o con preingreso, sin ingreso efectivo, hasta el día de llegada inclusive. Pagos, comprobantes, cargos, movimientos de cuenta, vouchers o pertenencia a un grupo derivan a una solicitud. Si el hotel habilita cobros en línea, se requiere revisión de Reservas para evitar cancelar mientras se está creando un cobro externo. Reservas con ingreso, finalizadas o con llegada pasada requieren contacto con el hotel. No se registran devoluciones ni se modifican cobros o facturas por este enlace.

Las anulaciones del PMS conservan el comprobante original de la solicitud y el historial, liberan la disponibilidad y generan un aviso de cancelación. Planning también invalida el listado del motor para que se refresque. No se borra la reserva.

## Operación y alcance

- Se crea una cola transaccional con cada solicitud nueva y cada cambio a confirmada o cancelada. No hay llamadas al proveedor dentro de la transacción de reserva. El trabajador procesa periódicamente la cola y cada aviso se reclama una sola vez, incluso con varias instancias.
- No se hace envío retrospectivo al instalar este cambio. No se cancela ni se reenvía automáticamente ninguna reserva existente, incluida la referencia de Lucía en la 501.
- Un envío interrumpido o incierto no se reintenta solo. El procesamiento que queda interrumpido más de diez minutos se marca para revisión.
- Los enlaces usan secretos aleatorios y no se listan en la configuración. El registro de aplicación usa patrones de ruta y excluye sus valores; la telemetría excluye estas páginas y sus consultas. Las consultas del enlace no se cachean.
- El diálogo real de Planning y su endpoint se prueban con reservas ficticias, sin enviar correos reales ni contactar ARCA. Esto no acredita el estado particular de la reserva de Lucía: requiere lectura autenticada de esa reserva y del error observado en su PC.

No cambia la política comercial de un plan, las integraciones OTA, los permisos de anulación, los movimientos fiscales ni los cobros existentes.
