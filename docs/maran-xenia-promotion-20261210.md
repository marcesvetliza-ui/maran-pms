# Funciones promovidas de Xenia a Maran

Fuente verificada: versión de Xenia `318ffdf643573d51404456d5c4261478acfeca41`. Base de Maran: `a2b2f8a2533ca3aa4bf5f3e060bcd27ca69df256`.

- Novedades internas, pizarras por área, accesos desde cada sector, reserva/check-in y tablero personal con tarjetas autorizadas.
- Equipos e instalaciones dentro de Mantenimiento: fichas, ubicación, estado, vínculo a órdenes e historial atribuido. Se conservan los bloqueos por habitación/piso que ya tiene Maran.
- Seguimiento comercial desde el botón de Presupuestos. Cada presupuesto, huésped y reserva puede abrir una consulta vinculada. La agenda está en `/presupuestos/seguimiento`; el registro limitado está en `/presupuestos/seguimiento/nuevo`. Sus permisos se administran en la sección Presupuestos. No se agrega una entrada comercial independiente en el menú de Hospitalidad.

Las tablas nuevas se crean de forma aditiva en la migración normal y en la preparación de arranque. No se importan registros, oportunidades, fichas ni preferencias del piloto. Las novedades conservan las notas/alertas de Maran como fuente original y sus restricciones por área. Los contactos comerciales son registros manuales y no disparan correos ni WhatsApp. Los historiales no modifican Caja ni saldos.

El asistente y la configuración de Mercado Pago de Xenia siguen fuera de esta publicación. Quedan identificados para otra entrega el cierre mensual por áreas con PDF de versiones y el mensaje para compartir enlaces de pago, este último ligado al circuito de Mercado Pago todavía en pruebas.
