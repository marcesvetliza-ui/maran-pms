# Novedades internas · Maran PMS

Ubicación: Hospitalidad → Novedades internas. Acceso directo `/hospitality/internal-news`.
El enlace anterior `Hospitalidad?tab=handover` abre la nueva pestaña.

## Uso cotidiano

- **Nueva novedad:** texto, hoy por defecto, área propia y otras áreas opcionales. Puede programarse para una fecha o un período.
- **Aviso:** sale de la vista activa al vencer y permanece en Historial.
- **Hay algo por hacer:** permite Hecho; si vence sin hacerse sigue en Pendientes anteriores. Hecho registra persona y fecha. Las tareas generales pueden reabrirse.
- **Reserva/habitación opcional:** una novedad de llegada puede seguir la fecha actual de entrada; fecha fija conserva el período elegido. Se consulta también en el detalle de la reserva y en el check-in, sin confirmaciones obligatorias ni bloqueos.
- **Pizarra por área:** texto, autor, actualización y vigencia Solo hoy / Hasta una fecha / Hasta que se quite. Vaciarla la retira; las versiones se conservan en Historial. Elegir un área en el filtro permite editar incluso una pizarra vacía.
- **Hoy, Próximas, Historial:** los futuros no llenan Hoy. Las tareas anteriores tienen su propio cupo paginado para no quedar detrás de avisos nuevos. Leer nunca resuelve una tarea.
- **Pases anteriores:** consulta de los snapshots y constancias anteriores desde Historial, para quienes ya poseen el permiso anterior y Hospitalidad. No se exige continuar ese circuito.

## Permisos

`sidebar:/hospitality/internal-news` permite acceder sin habilitar el resto de Hospitalidad.
`api:internal-news:operate` permite crear, operar tareas visibles y actualizar la pizarra de áreas autorizadas.
`api:internal-news:edit` permite corregir/retirar novedades de otras personas dentro de esas áreas. Quien crea puede corregir o retirar sus novedades visibles con permiso de operación.
`api:internal-news:area:<área>` define las áreas consultables. Roles operativos reciben inicialmente su área; administración/gerencia, todas. Los permisos se siembran una vez y las revocaciones se conservan.
Un operador puede dirigir una comunicación a otras áreas sin recibir por ello acceso a sus datos. Si no es destinatario, el aviso no aparece en su vista. Un rol sin áreas asignadas no consulta registros ni crea novedades.
Reservas y nombres de huéspedes solo se muestran a quien tiene acceso a Reservas o Check-in. Los otros sectores reciben texto operativo y referencia de habitación. Este cambio no amplía los demás endpoints históricos de Hospitalidad.

## Conservación e integración

El texto y la resolución siguen en sus fuentes originales: `reception_handover_notes`, `stay_notes`, `hospitality_alerts`. `internal_news_metadata` agrega únicamente audiencia, fecha, relación y retiro; no crea otro ledger de pendientes. Las notas y alertas se resuelven en su origen, incluida la campana existente.
Los pases guardados no se reescriben. Sus referencias actuales respetan las áreas autorizadas: conservar el snapshot anterior no permite ver cambios posteriores de otra área. La nueva tabla entra en el respaldo público dinámico existente. Las relaciones opcionales usan SET NULL: una comunicación no impide borrar la entidad relacionada.
Creación y pizarra usan identificadores de solicitud para reintentar sin duplicar. Ediciones usan huellas del contenido/versión; los conflictos conservan el texto. Nota, metadatos y auditoría se guardan en la misma transacción. Ante un resultado de guardado incierto puede cerrarse el formulario y retomarse en la misma pantalla, conservando texto e identificador en memoria sin reenviarlo automáticamente.
No se abren/cierran turnos de Caja, no se registran cobros y ninguna operación del PMS depende de resolver novedades.

## Alcance de publicación

Promovido selectivamente a Maran desde la versión probada en Xenia. Se trasladan código, tablas y permisos; no se copian registros del piloto ni funciones del asistente.
