# Bandeja permanente del motor de reservas

En **Motor de Reservas → Reservas** se consultan todas las reservas recibidas por el motor propio, con vistas de **Todas**, **Pendientes de asignación**, **Asignadas** y **Canceladas**. Asignar o cancelar cambia su estado y conserva su presencia en la bandeja.

La búsqueda admite huésped, código o email. Las fechas pueden filtrar la recepción de la solicitud —según la hora argentina— o su estadía. Los contadores respetan los filtros y el listado se pagina de a 25 registros. Las reservas asignadas incluyen el acceso a su ficha del PMS; las pendientes conservan el diálogo habitual para asignar habitación.

## Solicitud original y datos actuales

Las nuevas confirmaciones guardan una copia de la solicitud en la misma transacción que crea la reserva. Si esa copia no puede persistirse, la confirmación completa se revierte. Incluye los datos ingresados por el huésped, fechas, adultos y niños, categoría, plan, importe total, preferencia de camas y observaciones. La copia original es de solo lectura, incluso si posteriormente se cambia el titular o la estadía del PMS.

El detalle muestra por separado la solicitud original y los datos actuales del PMS. Se consulta el historial existente de la reserva, hasta los últimos 100 movimientos; las asignaciones y cancelaciones realizadas desde los endpoints del motor agregan su registro de operador. El enlace al PMS permite continuar la gestión habitual.

Las reservas web anteriores vuelven a aparecer con los datos que siguen guardados. Se identifican como anteriores al guardado de solicitudes originales; no se reconstruyen ni se presentan datos actuales como si fueran los recibidos originalmente. Los importes mostrados son totales de estadía, no tarifas por noche.

## Compatibilidad y controles

- El endpoint anterior de reservas pendientes sigue disponible. El Dashboard y sus pendientes conservan su funcionamiento.
- La bandeja y el detalle requieren el permiso existente **Motor de Reservas** y no se exponen a visitantes del motor público.
- Asignar y cancelar se serializan con los bloqueos canónicos del PMS. Los reintentos de la misma operación son idempotentes y no reabren reservas procesadas. Una solicitud con movimientos registrados se gestiona desde el PMS para su anulación.
- La tabla aditiva `booking_engine_receipts` conserva las copias originales. No duplica reservas ni crea cargos, cobros o comprobantes. Su registro se conserva aunque se elimine la reserva operativa vinculada.
- Una reserva nueva sigue identificada en esta bandeja si luego se cambia su origen comercial en el PMS, porque se conserva el vínculo con su solicitud de motor.

Esta bandeja corresponde al motor propio de Maran PMS. No importa correos ni reservas que nunca llegaron al sistema desde otros motores externos.
