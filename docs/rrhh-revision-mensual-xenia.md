# Revisión mensual y novedades para el estudio en Xenia

La pestaña **RRHH → Revisión mensual** reutiliza colaboradores, turnos, fichadas efectivas y novedades del módulo. El período incluye a quienes trabajaron durante el mes, aunque hoy estén de baja. No depende de haber terminado la conexión física del fichador: los días sin registros se identifican sin declararlos ausencias, ni generar descuentos o fichadas.

Cada persona muestra minutos registrados, programación de referencia, inconsistencias y correcciones pendientes. Las horas no son una liquidación de haberes ni un cálculo automático de horas extra. No se modifica la asistencia desde esta pantalla; las correcciones siguen el circuito auditado existente.

## Revisión y novedades

Quien ya tiene permisos de aprobación, asistencia y confidencialidad puede guardar la revisión dentro de su alcance. Al guardar como revisado valida las anotaciones seleccionadas para ese mes, sin alterar sus estados originales. Las solicitudes aprobadas se consideran autorizadas incluso si se cerró después su seguimiento. Las solicitudes pendientes, rechazadas y anuladas no se exportan como aprobadas.

El comentario y la selección quedan asociados a los datos revisados. Si cambian las novedades, las fichadas, la programación o los datos laborales, la revisión avisa cambios posteriores. No se pierde el borrador por un error o una actualización concurrente de la otra responsable. Se puede revisar la información actual conservando el comentario y la selección, y volver a validar. Una revisión desactualizada no sigue validando anotaciones silenciosamente.

Los motivos confidenciales se pueden consultar con su permiso, pero no se copian automáticamente al detalle de novedades para el estudio: por defecto se exporta el tipo de novedad. RRHH puede escribir un detalle administrativo específico. El resumen incluye los comentarios que RRHH escribe expresamente para esta revisión.

## Versiones y entrega

Con el alcance global y los permisos existentes de asistencia, confidencialidad, aprobación y exportación se puede guardar una versión del mes. No se exige tener todos los colaboradores revisados ni resolver todas las inconsistencias. La versión conserva los pendientes y el estado de revisión, y nunca bloquea nuevas novedades, otro mes, Caja u otros módulos.

Cada versión mantiene una copia consistente de la información y sus validaciones. Sus archivos siempre se generan desde esa copia, no desde las fichadas o notas actuales. Los cambios posteriores se muestran al comparar con la revisión actual y se pueden guardar en una nueva versión; no sobrescriben las anteriores. Los reintentos con una misma referencia recuperan la versión ya creada. Los cambios concurrentes generan un aviso para actualizar antes de guardar, sin duplicar el mismo envío.

Se descargan tres CSV UTF-8 para abrir en Excel, separados por punto y coma y con fórmulas neutralizadas:

- **Resumen:** colaborador, modalidad, ingreso/baja, tiempos de referencia, datos a revisar, estado y responsable de revisión, observaciones y cantidades de novedades.
- **Novedades validadas:** fechas originales y tramo del mes, días de ausencia, días de vacaciones y período correspondiente, validación y detalle administrativo. Los francos anexos se mantienen separados al distribuir vacaciones entre meses.
- **Asistencia detallada:** registros por fecha, programación y observaciones. La falta de fichadas no se denomina ausencia.

Descargar no implica que el archivo haya sido enviado. **Marcar esta versión como entregada** registra responsable, fecha y referencia opcional; no manda correos. Los envíos reales al estudio siguen siendo manuales. La entrega de una versión no impide preparar otra corregida.

## Integración y respaldo

Las tres tablas nuevas permanecen en `hr_private`. Se conserva el requisito existente de respaldo privado para las escrituras; la consulta sigue disponible sin él. Las copias v4 incluyen revisiones, versiones y constancias de entrega. Se siguen verificando copias v1, v2 y v3. Los actores quedan incluidos en la conciliación de usuarios al restaurar y las descargas requieren sesión, permisos y alcance global; los archivos no se publican por URL abierta.

Esta entrega se prepara exclusivamente sobre la rama del piloto de Xenia. No modifica Maran, el asistente, su configuración ni sus presupuestos. Los ejemplos de prueba son sintéticos y no se incluye personal real en el repositorio.
