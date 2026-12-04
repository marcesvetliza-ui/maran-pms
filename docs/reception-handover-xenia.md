# Pase de turno de Recepción en Xenia

Se abre en **Hospitalidad → Pase de turno**, también con `/hospitality?tab=handover`. Reúne las alertas y notas de Hospitalidad en su origen y añade pendientes generales sin reserva. No abre, cierra ni condiciona turnos de Caja. Se puede guardar un pase informativo vacío, con tareas vencidas, sin responsable o con pases anteriores todavía sin recibir.

## Pendientes y seguimiento

El tablero muestra estadías actuales, llegadas de los próximos siete días y los seguimientos asignados o incluidos antes en un pase. Un seguimiento entregado no desaparece al salir el huésped: se muestra la situación de la reserva para que Recepción lo gestione. Se pueden incluir otras fechas, estadías anteriores y canceladas, y consultar también los resueltos. Los resultados tienen paginación y total; los filtros no ocultan un recorte fijo de filas.

Las notas y alertas conservan su estado en `stay_notes` y `hospitality_alerts`. El responsable y el vencimiento del seguimiento de Recepción son metadatos; no crean una segunda lista de estados ni cambian asignaciones de Housekeeping, cocina u otras áreas. Resolver desde el pase actualiza el mismo origen y cierra su aviso existente. Una resolución desde Hospitalidad se refleja al actualizar el pase. Las copias automáticas de preferencias del check-in se excluyen, como en los avisos existentes.

Un pendiente general tiene título, detalle y prioridad, con responsable y fecha opcionales. No exige inventar una reserva para registrarlo. Se puede corregir, resolver o reabrir con historial. Para un pedido asociado a una reserva se utiliza **Crear nota vinculada a una estadía**, que lleva al circuito existente de notas.

Los formularios conservan los borradores ante errores. El seguimiento detecta la versión de otra persona y permite ver sus valores antes de reutilizar la versión actual conservando el borrador. Las creaciones reintentan con la misma referencia. Una resolución vieja no vuelve a cerrar un general que otra persona reabrió después.

## Entregar y recibir

Se seleccionan hasta 200 pendientes por pase, conservando la selección al paginar, y se escribe una referencia, mensaje y destinatario opcional. Al guardar se registran los datos de los orígenes en ese momento; los estados futuros siguen viniendo de las fuentes originales. La copia histórica no se modifica al resolver, editar o eliminar el origen. Un origen borrado se identifica como **Origen no disponible**, nunca como resuelto.

Consultar un pase no deja constancia de recepción ni marca avisos como leídos. **Dejar constancia de recepción** registra expresamente la persona autenticada, fecha y comentario opcional. Cada persona puede recibirlo una vez; se conservan las constancias de todas las personas que lo recibieron, sin sobrescribir a la primera. El destinatario orienta la entrega y no impide que otro integrante autorizado cubra la recepción. Esta constancia no resuelve ningún pendiente ni condiciona la siguiente entrega.

## Permisos, auditoría y despliegue

La API exige sesión, acceso a Hospitalidad y **Pase de turno de Recepción: pendientes, responsables y constancia de recepción**, visible en **Permisos por rol → API — Hospitalidad**. Se habilita inicialmente para administrador, gerente, jefe de recepción, recepción, comercial y responsable de área. Los roles personalizados pueden recibirlo desde el mismo catálogo. Se utiliza la siembra existente por recurso y no se reponen permisos revocados en despliegues posteriores.

Las cuatro tablas operativas nuevas se incluyen en el respaldo general del PMS. Las altas, cambios, resoluciones y constancias se auditan con la identidad de la sesión; el cliente no decide quién actuó. Actualizar el origen, su aviso y la auditoría es atómico. La entrega no envía correos ni mensajes externos y no instala procesos adicionales.

Esta entrega se prepara sólo para el piloto de Xenia. Conserva las mejoras de RRHH y el asistente; no modifica Maran, cobros, anticipos, grupos, saldos ni facturación. Las pruebas utilizan personal, reservas y datos sintéticos en bases locales descartables.
