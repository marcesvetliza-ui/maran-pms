# Planning y salones de eventos

Al crear o editar un evento se selecciona uno o varios salones. Se conserva una sola ficha, código, cuenta, cargos, pagos y facturación. En las fichas anteriores se utiliza su salón original hasta que se editen.

**Parque Urquiza** ocupa Mitre y Rivadavia. La relación se guarda por identificadores para conservarse aunque cambien los nombres. Si el catálogo no tiene una fila de Parque Urquiza, el selector ofrece un acceso para marcar ambas alas. Se puede añadir Rosedal u otro salón a la misma selección. Las alas incluidas en un espacio combinado se muestran marcadas y no se agregan nuevamente como otra selección.

El mismo evento aparece en cada espacio ocupado, pero se cuenta una sola vez. Se puede añadir otro evento en el mismo salón con un horario distinto. Al guardar, el servidor comprueba todas las salas y sus componentes dentro de una transacción con un bloqueo común. Dos reservas simultáneas no pueden apropiarse del mismo espacio. Los eventos facturados o realizados siguen ocupando sus fechas; cancelar libera la disponibilidad. Se revisan también cambios sólo de horario y reactivaciones de eventos cancelados.

Con ambos horarios definidos se comprueba el intervalo real, incluidos eventos que terminan de madrugada y eventos de varios días. Si falta un horario, se reserva el período completo de fechas para evitar mostrar disponibilidad que no está confirmada.

En PC se muestra la semana; en celular, la agenda. Las dos vistas permiten buscar por evento/contacto y filtrar por salón y estado. Las tarjetas muestran hora, salones, asistentes y estado. Las acciones opcionales **Iniciar / Completar** se retiraron; se mantienen confirmación, cancelación, facturación e historial de estados anteriores.

La **hoja de función** incluye todos los salones e instrucciones operativas por área. No imprime el bloque «Servicios contratados», cargos ni liquidación. Los cargos y pagos permanecen en la cuenta del evento. Las filas de salones y datos se ajustan a varias líneas para evitar superposiciones.

Los eventos propios de Restaurant conservan su circuito y quedan fuera de la ocupación de los salones del hotel.

## Migración

Se agregan `events.event_room_ids` y `event_rooms.component_room_ids`, ambas columnas opcionales, pertenecientes a la extensión de Eventos. Sus proyecciones y escrituras se mantienen separadas del modelo de instalación del núcleo compartido; se conserva su verificación de versiones. No se modifican cargos, pagos ni comprobantes. La composición inicial de Parque Urquiza se completa sólo si el catálogo identifica de forma única a Mitre y Rivadavia, sin reemplazar configuraciones existentes. Una composición usada en eventos no se cambia ni se borra: se conserva el historial.

## Validación

Pruebas PostgreSQL por endpoints reales: cuenta única, cargos conservados, PDF operativo de una página con 30 cargos que no se imprimen, ocupación de todos los espacios, concurrencia, edición de horarios, cancelación/reactivación, cambios de nombres y compatibilidad con fichas antiguas. Pruebas de interfaz para filtros, conteo único, agenda móvil, selección de salones y errores de disponibilidad. Revisión visual de escritorio y celular, sin desbordamiento horizontal móvil.
