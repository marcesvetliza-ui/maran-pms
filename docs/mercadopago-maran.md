# Mercado Pago en Maran: señas de reservas individuales

Maran dispone de una configuración propia para cobrar señas en ARS mediante Checkout Pro. Empieza sin cuenta conectada: no toma credenciales ni preferencias de Xenia, y el botón de la reserva sólo aparece después de configurar una cuenta real. No se habilitan grupos, SPA, eventos, presupuestos ni motor de reservas en esta etapa.

## Configuración privada

En Configuración → Pagos online, un administrador carga el Access Token productivo de la cuenta real de Maran y la clave de firma de Webhooks. La pantalla entrega la URL de notificaciones de Maran. No se comparten claves por chat ni se guardan en el navegador. Antes de conectar, el servidor consulta `/users/me`: exige credencial APP_USR, un receptor válido de Argentina y etiquetas que no identifiquen una cuenta virtual. La consulta devuelve sólo ID receptor y clasificación de cuenta, nunca el perfil completo ni secretos.

Las claves se cifran con AES-256-GCM, asociadas a su configuración y propósito. Se usa `ONLINE_PAYMENTS_ENCRYPTION_KEY`, o un `SESSION_SECRET` de al menos 32 caracteres, con derivación exclusiva de Maran. Esa clave debe mantenerse estable para consultar enlaces anteriores. Cada configuración nueva conserva las credenciales originales de sus enlaces históricos. No reasigna pagos al receptor nuevo.

Las tablas `maran_online_payment_configs`, `maran_online_payment_links`, `maran_online_payment_receipts` y `maran_online_payment_notifications` son propias de esta integración. No modifican las tablas piloto de Xenia. El perfil explícito `APP_ENV=pilot` deshabilita estas rutas y su trabajador aunque `NODE_ENV=production`. Las pruebas locales sólo admiten transportes simulados; el transporte real se bloquea fuera del proceso productivo de Maran.

## Desde la reserva

Recepción abre una reserva individual activa, elige el importe de la seña en ARS y su vencimiento y genera un enlace. Puede copiar el mensaje para compartirlo manualmente. El PMS no envía mensajes automáticamente. El importe y la identidad del intento quedan fijados antes de pedir la preferencia. Un error incierto conserva el mismo intento: se consulta el resultado, sin repetir a ciegas el POST.

El regreso del navegador no acredita dinero. Un Webhook válido sólo encola el ID del pago. El trabajador consulta pago y orden directamente a Mercado Pago y exige modo real, cuenta receptora original verificada, ARS, importe, referencia y preferencia coincidentes, fecha de aprobación válida y estado `approved`.

Sólo el escritor existente de cobros registra el importe bruto como un anticipo, con método Mercado Pago y una única fila en pagos, Caja y folio. No descuenta comisiones ni emite una factura o un comprobante ARCA. No cambia las fechas ni el estado de la reserva. Si falla el registro local, la transacción se revierte y se reintenta el mismo pago.

Pagos pendientes, en proceso, autorizados sin acreditación, rechazados o cancelados no generan anticipos. Una devolución, contracargo, segundo pago del mismo enlace, reserva cerrada/grupal, aprobación posterior al vencimiento o discrepancia de identidad queda en revisión. Las revisiones no se liberan automáticamente porque una consulta posterior parezca válida. Los ajustes de cobros siguen en su circuito habitual.

## Recuperación y concurrencia

El trabajador también busca los pagos de un enlace pendiente cuando falta la primera notificación. Una pasada toma un enlace, con reserva temporal en PostgreSQL, y realiza un GET de búsqueda acotado a veinte resultados. Sólo encola IDs de la referencia consultada; el consumidor vuelve a verificar cada pago antes de registrar dinero.

Cada enlace se reconsulta a los cinco minutos de un resultado correcto. Los errores esperan de dos a sesenta minutos. Las respuestas tardías no pueden liberar una reserva temporal nueva. Se consideran hasta siete días después del vencimiento para encontrar pagos aprobados previamente; fuera de esa ventana siguen disponibles la notificación y la consulta manual. No se promete un plazo exacto de acreditación ante demoras o trabajo acumulado.

Los pagos registrados salen de la consulta periódica. Los bloqueos financieros, la identidad por cuenta/pago del proveedor y la transacción del escritor existente evitan duplicar los asientos ante notificaciones, consultas y respuestas perdidas concurrentes. Un intento del navegador se resuelve si el servidor encontró su pago, aunque ya no tenga un checkout reutilizable.

## Validación y activación

Las pruebas automatizadas usan un proveedor simulado y PostgreSQL descartable; no hacen compras ni validan la aceptación real de Mercado Pago. La publicación no carga ninguna cuenta ni crea un enlace real. Después de conectar la cuenta privada deben comprobarse un pago elegido por el hotel, la recepción de su Webhook y su registro único antes de extender el uso operativo. La comprobación de despliegue consulta únicamente el estado de conexión y la protección del formulario; nunca carga credenciales ni genera un cobro.

Referencia del contrato: SDK oficial Mercado Pago para Node, guías de Checkout Pro y Webhooks. API usada: `/users/me`, `/checkout/preferences`, búsqueda de preferencias, `/v1/payments/search`, `/v1/payments/:id` y `/merchant_orders/:id`. Destinos fijos, HTTPS, sin redirecciones y sin reintentos automáticos de escrituras.
