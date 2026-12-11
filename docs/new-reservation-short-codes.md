# Códigos cortos para reservas nuevas

Las nuevas reservas individuales usan referencias `RES-000001`, `RES-000002`, etc. El código se asigna en el servidor al guardar. PostgreSQL comparte un contador atómico entre Recepción, duplicaciones, Motor de Reservas y asignaciones OTA, para que dos equipos no emitan el mismo número. Los números no se reinician al cambiar de fecha o reiniciar el servidor.

Las reservas anteriores conservan su código, UUID, enlaces y referencias externas. La migración sólo agrega `reservation_short_code_seq`; no renumera reservas. El generador omite referencias cortas que ya existan por una importación o asignación anterior. Los códigos de grupo que ya eran breves y las referencias personalizadas explícitas de importación conservan su circuito. Los códigos automáticos enviados por navegadores anteriores se reemplazan por una referencia nueva al guardar.

La búsqueda, confirmaciones y documentos usan el mismo campo de referencia existente, por lo que muestran automáticamente el nuevo formato. Los números de reserva de Booking, Despegar y otros canales se conservan por separado.

Puede haber saltos de numeración por solicitudes descartadas, errores o pantallas de versiones anteriores que reservaban una referencia al abrirse. No es una numeración fiscal. A partir del millón se agrega una cifra; no se trunca ni se repite el contador.

Verificación: solicitudes simultáneas contra PostgreSQL real, omisión de una referencia existente, preservación de códigos antiguos y referencias OTA, y creación desde HTTP con generador asíncrono y referencia antigua enviada por un navegador desactualizado. No se crearon reservas reales para probar este cambio.
