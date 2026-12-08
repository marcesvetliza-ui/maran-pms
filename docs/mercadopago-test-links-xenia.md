# Mercado Pago: enlaces de seña en Xenia

Primera etapa para reservas individuales, en ARS y con cuentas/medios de prueba. La implementación se publica exclusivamente en la rama piloto. `APP_ENV=production` deshabilita las rutas y el arranque del trabajador. El asistente y Maran no forman parte de esta entrega.

## Configuración y prueba del proveedor

1. En Administración → Pagos online, copiar la URL de notificaciones.
2. Crear o identificar una cuenta vendedora de prueba de Argentina y otra compradora de prueba. Mercado Pago indica usar las «credenciales productivas de una cuenta de prueba» para configurar la integración: no son las de la cuenta habitual del hotel. Cargar el Access Token APP_USR de esa cuenta vendedora de prueba y su clave de firma de Webhooks en el formulario privado de Xenia. La API debe confirmar `test_user` y `MLA`; un token TEST estático de la cuenta habitual ya no habilita crear preferencias de Checkout Pro. No compartir secretos por correo o chat.
3. Abrir una reserva individual de prueba → Folio → Enlace de pago · Prueba. Elegir importe y vencimiento y generar. Se entrega `init_point`, validando HTTPS, host exacto `www.mercadopago.com.ar`, ruta e identidad de la preferencia, únicamente después de verificar la cuenta receptora de prueba. No se usa `sandbox_init_point` ni se cambia su host manualmente.
4. Usar comprador y medios de prueba diferentes del vendedor. Recorrer aprobación, rechazo, pendiente/demora y notificaciones repetidas. Consultar desde la reserva si no llega la notificación. Verificar un único pago, movimiento de Caja y movimiento de folio y el mismo total de la seña. No se emite una factura ni se cambia el estado de la reserva.
5. En un pago aprobado con registro local pendiente, no volver a registrar el cobro manualmente. Se conserva la evidencia y se reconsulta al proveedor antes de reintentar. Una devolución, contracargo, segundo pago, reserva cancelada/grupal, discrepancia de identidad o aprobación tardía queda en revisión; no se aplican correcciones financieras automáticas.

La prueba real del proveedor queda pendiente hasta configurar credenciales, firma y comprador de prueba. Las pruebas automatizadas utilizan transportes simulados y PostgreSQL local; no son pagos de Mercado Pago ni demuestran aceptación del checkout o entrega de webhooks reales. El comportamiento real de las credenciales y notificaciones debe verificarse antes de ampliar a producción, grupos, presupuestos o motor.

### Revisión de la cuenta guardada

Administración → Pagos online → **Revisar cuenta guardada** consulta únicamente `/users/me` con la credencial cifrada actual. Muestra ID receptor, Argentina, presencia de `test_user` y si se usa token TEST o credencial de una cuenta de prueba. No devuelve correo, perfil completo, token ni firma. Sólo Admin puede consultarlo y las rutas siguen deshabilitadas en producción. La respuesta debe coincidir con el receptor guardado; una discrepancia no modifica credenciales ni enlaces.

Un token TEST de una cuenta habitual se distingue de una cuenta identificada por el proveedor como de prueba. La comprobación de identidad no garantiza aceptación del checkout y no cambia el contrato financiero. El comprador de prueba debe ser distinto del receptor. El estado de un enlace creado sin un pago informado se muestra como **Enlace listo · Sin pago informado**, separado de un pago pendiente/en proceso.

### Corrección del checkout y enlaces anteriores

La [guía oficial de Checkout Pro publicada por Mercado Pago](https://github.com/mercadopago/mercadopago-claude-marketplace/blob/main/plugins/mercadopago/skills/mp-integrate/references/guides/checkout-pro.md), actualizada el 22/06/2026, especifica `init_point`, no `sandbox_init_point`. Su guía `mp-test-setup` distingue los APP_USR para Checkout Pro de los TEST estáticos para Checkout API/Bricks/Payments. Esto corrige la selección de URL de la primera implementación.

Los enlaces anteriores conservan preferencia, credenciales e historial. Su pago se puede seguir consultando con las credenciales originales, incluso si esa configuración ya no sirve para crear preferencias nuevas. Las URLs sandbox anteriores no se ofrecen para abrir/copiar. Si todavía no hay pagos informados y la cuenta original cumple el nuevo control de prueba, «Consultar pago» puede recuperar `init_point` mediante GET de la **misma preferencia**, verificando de nuevo receptor, referencia, importe, moneda y vencimiento; nunca crea otra para reparar la URL. Una cuenta habitual con token TEST no se convierte a cuenta de prueba automáticamente. Un cambio de cuenta requiere una configuración nueva y no reasigna enlaces históricos.

El registro financiero sigue exigiendo `live_mode=false` y `approved`, con todas las comprobaciones de identidad e idempotencia existentes. Un resultado del proveedor que no cumpla esa condición sigue en revisión, sin acreditar dinero. La aceptación real del checkout y el contrato de modo informado por el proveedor se deben comprobar con las nuevas credenciales antes de dar por terminada la prueba.

## Integración e identidad

`online_payment_links` conserva la intención y la preferencia, y `online_payment_receipts` evidencia del proveedor y el ID del pago existente. No constituyen una segunda cuenta: sólo el escritor actual `createReservationPaymentWithLedger` registra el anticipo en `payments`, Caja y folio. Usa el importe bruto confirmado, sin descontar comisiones ni emitir ARCA. Importe, moneda, receptor, referencia externa y orden/preferencia deben coincidir. Sólo `live_mode=false` y estado `approved` pueden iniciar ese registro.

La intención con UUID se persiste antes del único POST de preferencia; se conserva su hash y se envía la misma clave de idempotencia. Ante respuesta perdida se consulta la preferencia por referencia o por orden verificada, sin repetir a ciegas el POST. Los errores que prueban que no se creó un enlace conservan el formulario editable; los resultados inciertos conservan el mismo intento en la sesión por usuario/reserva.

El regreso del navegador no acredita pagos. El webhook comprueba HMAC-SHA256, ID y timestamp (cinco minutos), persiste el identificador en una cola y responde sin esperar la consulta de Mercado Pago. La preferencia solicita notificaciones Webhooks mediante `source_news=webhooks`. Un trabajador obtiene el pago y su orden directamente de la API y registra las proyecciones de dinero bajo los bloqueos financieros existentes. Sus reintentos están separados del trabajo de Recepción. Las solicitudes concurrentes y los fallos de commit conservan la identidad del pago y la transacción completa.

Las credenciales se cifran con AES-256-GCM y datos autenticados por versión/tipo. La clave maestra es `ONLINE_PAYMENTS_ENCRYPTION_KEY`, o `SESSION_SECRET` con al menos 32 caracteres, con derivación de propósito independiente. Mantenerla estable y respaldada. La API nunca devuelve los secretos ni guarda tarjetas o respuestas completas del proveedor. Una nueva configuración no reasigna enlaces anteriores: conserva sus credenciales e identidad histórica. Si se revocan credenciales anteriores, sus enlaces requieren revisión y consulta con acceso válido a esa cuenta.

El permiso `api:online-payments:manage` se siembra una sola vez para Admin, Gerencia, Recepción, Jefe de Recepción y Comercial y se administra en la matriz existente. Sólo Admin configura credenciales. Las rutas públicas no exponen identidad de huéspedes ni estado de pagos. Las rutas privadas exigen sesión y permiso; no se aceptan destinos arbitrarios de API, checkout o retorno.

Contrato contrastado con el SDK oficial de Mercado Pago para Node, versión 3.7.0 (tipos de Preference, Payment y MerchantOrder), y sus guías públicas `docs/webhooks.md` y `docs/request-options.md`. API utilizada: `/users/me`, `/checkout/preferences`, búsqueda/consulta de preferencias, `/v1/payments/search`, `/v1/payments/:id` y `/merchant_orders/:id`. Transporte acotado a ocho segundos, sin redirecciones ni reintentos automáticos de escrituras.
