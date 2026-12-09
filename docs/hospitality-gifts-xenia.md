# Presentes de Hospitalidad

Entrada: Hospitalidad → Presentes de Hospitalidad, o `/hospitality/presents` para un rol que solo tenga este acceso.

## Permiso

«Gestionar presentes de Hospitalidad» (`sidebar:/hospitality/presents`) protege pantalla, búsquedas, historial y todas las escrituras. Inicialmente se otorga a Admin, Gerencia y Comercial. El permiso general de Hospitalidad no lo reemplaza. La auditoría general también oculta los registros de presentes si falta este permiso. Se administra con los permisos existentes; una revocación no se restablece al reiniciar.

## Uso

- **Disponibles:** presentes, cantidad y ubicación. El nombre y la ubicación pueden corregirse con motivo, sin reescribir los nombres históricos.
- **Registrar adquisición:** presente, cantidad y fecha; procedencia, importe y comprobante son opcionales. «Ingreso nuevo» incorpora existencias; «Ya ingresado en Inventario» deja una referencia sin volver a sumar. Para vincular un artículo existente se eligen artículo y depósito. El importe es informativo: no genera compras, gastos, Caja ni cambios de valuación.
- **Programar entrega:** destinatario, cantidad, fecha y motivo; huésped, reserva, habitación, empresa o grupo son opcionales. Puede escribirse un destinatario externo. La programación no reserva ni descuenta existencias. Las vencidas siguen pendientes; se admiten entregas parciales.
- **Registrar/confirmar entrega:** registra la fecha real y quién entregó; descuenta mediante el consumo de Inventario. Una fecha futura se registra como programación. Si falta stock o configuración, la entrega física queda registrada y el consumo pendiente se muestra para revisar, sin producir existencias negativas.
- **Historial:** adquisiciones, entregas y programaciones, con búsqueda, período, autor y cambios. Las correcciones de programación y anulaciones requieren un motivo y conservan los datos originales. Anular una entrega revierte exactamente su consumo; anular una adquisición ya consumida respeta los controles de existencias de Inventario.

## Integridad y privacidad

Se reutilizan artículos, depósitos, movimientos, consumos pendientes y reversiones canónicos de Inventario; no hay un saldo de existencias paralelo. Una cantidad programada conserva su unidad: si cambia la unidad del artículo se pide revisar la programación antes de interpretar esa cantidad en otra unidad. Los movimientos compartidos no incluyen destinatarios, motivos privados ni referencias o importes de cortesía.

Cada envío tiene un identificador único, una transacción con auditoría y control de versiones para cambios concurrentes. Ante una respuesta incierta se consulta el resultado o se reintenta explícitamente el mismo envío. Solo se conserva ese identificador en la sesión del navegador; no se guardan destinatarios ni notas privadas. Cancelar un envío incierto espera su resultado o invalida ese identificador para impedir que un pedido demorado se guarde después. Nunca se reenvía una entrega automáticamente al recargar.

Promoción a Maran (9 de diciembre de 2026): se incorpora el módulo validado en Xenia, sus permisos y su esquema de datos. Los registros de prueba de Xenia no se copian a Maran.

## Validación

Pruebas de PostgreSQL con datos sintéticos: permisos y revocación, idempotencia/concurrencia, adquisiciones y stock existente, programación sin descuento, entregas parciales, stock pendiente y reintento, anulaciones y correcciones, cambios de unidad y reversión completa ante fallo de auditoría. En cada caso se verifica que no se creen movimientos financieros. Se prueban también el motor de existencias existente, permisos y recuperación del formulario. Revisión visual local de celular/escritorio y modo oscuro con Chromium.
