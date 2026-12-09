# Recuperar reservas canceladas al eliminar un bloque

## Problema y alcance

La X eliminaba el bloque completo y cancelaba sus reservas de cupo sin pasajero,
incluso cuando tenían habitación asignada. Conservaba las reservas y sus valores,
pero quitaba sus vínculos al bloque y no registraba la anulación en el historial
general. «Sin pasajero» no significa «sin habitación».

La corrección agrega una eliminación revisada y recuperación desde el grupo.
No contiene migraciones ni modifica cobros, facturas, cuentas corrientes,
tarifas, configuración fiscal o conexiones OTA. No recupera datos reales durante
el despliegue.

## Recepción

1. Abrir el grupo → **Reservas** → desplegar **Canceladas**.
2. Elegir **Restaurar** en una reserva, o **Restaurar reservas canceladas**.
3. Revisar códigos, fechas, importes, habitaciones y los cupos que se recuperarán.
   Si la habitación anterior dejó de estar disponible, elegir otra disponible de
   la misma categoría. No se cambia la tarifa por elegir otra habitación.
4. Indicar el motivo, confirmar la revisión y presionar **Restaurar**.

Se recuperan las mismas reservas como **Confirmadas**, sin hacer check-in.
No se recrean reservas, huéspedes ni movimientos económicos. Cuando la antigua
eliminación dejó sin bloque otros cupos activos del grupo, el resumen informa
su vinculación; esas reservas activas conservan todos sus datos.

La restauración verifica nuevamente disponibilidad, mantenimiento e inventario
en la vista previa y al confirmar, incluidos los cupos sin asignar de otros
grupos. Se detiene ante estadías pasadas, contratos inconsistentes,
historial de habitación o servicios especiales, vínculos ambiguos, cupos ya
reemplazados o actividad financiera que requiera conciliación. Si falla, no
guarda una recuperación parcial. Se puede recuperar una selección menor desde
los botones individuales si otra cancelada requiere revisión.

## Eliminar un bloque a futuro

La papelera del bloque en Grupos abre una revisión que enumera códigos, habitaciones y fechas afectadas.
Cancelar o cerrar esa revisión no modifica el grupo. Para eliminar se requiere
un motivo y confirmar explícitamente las reservas que se cancelarán.

No se elimina un bloque con pasajeros reales, estadías iniciadas, actividad
financiera o asignaciones del grupo aún sin identificar. Un navegador antiguo
que intente cancelar cupos sin la revisión recibe un rechazo sin cambios.
Las anulaciones nuevas quedan en el historial de la reserva, auditoría y
registro general de Anuladas; su recuperación se revisa desde el grupo.

## Garantías técnicas y verificación

- La vista previa utiliza una transacción de solo lectura. La confirmación
  exige la huella del estado revisado y vuelve a comprobarlo bajo los bloqueos
  financieros e inventario existentes.
- Reconstruye bloques a partir de categoría, fechas, plan y precio guardados;
  reutiliza capacidad existente y conserva identificadores y grillas por noche.
- La restauración genérica no puede eludir la revisión de cupos de grupo.
- Cambios de disponibilidad, contrato, capacidad o vínculos invalidan la
  confirmación. Un reintento o dos confirmaciones simultáneas no duplican cupos.
- Reserva, bloque, vínculos, historial y auditoría se guardan atómicamente.

Pruebas reales de PostgreSQL: reproducción de cuatro canceladas y dos activas
sin bloques, conservación de contratos y huéspedes, disponibilidad, selección
alternativa, concurrencia, actividad económica, reemplazos, mantenimiento,
ambigüedad, permisos y rollback de eliminación/restauración ante falla de auditoría.
Pruebas de interfaz: revisión previa sin mutación, motivo y confirmación,
recuperación individual y conjunta, cambio de habitación, errores y revalidación.

## Liberar un cupo sobrante desde Planning

La X de una celda **PEND.** abre **Liberar un cupo sin reserva**. La ubicación
visual del pendiente es orientativa: no prueba que esa habitación esté vinculada
al grupo. Planning y Grupos usan el mismo cálculo por identidad de bloque,
categoría contractual y fechas; no se descuentan las reservas de otro bloque de
la misma categoría.

La revisión muestra grupo, categoría, fechas, cantidad anterior y nueva, y las
reservas vinculadas que se conservarán. Requiere motivo y confirmación para
liberar exactamente **1 cupo**. No cancela reservas ni cambia habitaciones,
tarifas, cobros o comprobantes. Si el último cupo vacío se libera, se retira su
bloque, conservando las reservas históricas.

Una reserva pendiente vinculada también ocupa su cupo. La liberación se detiene
si no hay capacidad sin reserva o si existen vínculos de esa categoría por
revisar. Un aviso de otra categoría conserva su reserva y no impide liberar un
cupo sobrante. La confirmación valida nuevamente el estado bajo bloqueo y se
audita en la misma transacción; los reintentos con la misma revisión no liberan
un segundo cupo.
