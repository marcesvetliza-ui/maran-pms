# Preguntas obligatorias y lectura de opiniones

En Reseñas → Áreas y preguntas, **Respuesta obligatoria** aparece tanto en Agregar
pregunta como en Editar pregunta. No hace falta recrear las existentes. El valor
se comparte entre los sectores elegidos para esa pregunta, igual que su texto.
Las preguntas existentes y las nuevas son opcionales hasta marcar el casillero.

La obligación se aplica únicamente a preguntas activas y visibles del sector,
tanto en enlaces personales de Hotel como en encuestas genéricas. Las respuestas
abiertas exigen texto con contenido; las calificaciones exigen una puntuación o
la elección explícita de **No corresponde**. Esta última nunca cuenta como cero
en el promedio. La calificación general conserva su obligatoriedad anterior.
El navegador y el servidor validan las respuestas; un rechazo no consume el
enlace personal ni registra una encuesta incompleta. Si la configuración cambió
mientras el cliente respondía, se actualizan las preguntas conservando el borrador.
Las encuestas ya respondidas conservan sus respuestas y su historial.

Las opiniones nuevas, incluso con puntajes altos, ingresan **Sin leer**. Abrir su
detalle o comentario registra **Leído**, con fecha y operador, sin resolver el
caso ni completar sus notificaciones. **En seguimiento** y **Resuelto** se eligen
explícitamente desde Gestión interna → Guardar seguimiento. El contador de casos
por revisar sigue incluyendo los leídos cuyo seguimiento no está resuelto.

El ajuste de esquema agrega campos de obligatoriedad y primera lectura. También
quita cierres automáticos anteriores que tienen un evento de creación/recepción
y ningún seguimiento guardado por un operador, dejando un evento de corrección.
Los cierres explícitos y los registros antiguos sin evidencia suficiente se
conservan. No se inventan fechas de lectura anteriores al cambio.
