# Solicitudes de mantenimiento desde roles personalizados

Los roles personalizados podían abrir Mantenimiento si tenían su permiso de
acceso, pero el guard general rechazaba todas las escrituras de ese módulo.
No existía una acción que el administrador pudiera habilitar para cargar un problema.

En **Permisos por rol**, la sección **Mantenimiento** incorpora **Crear solicitudes
de mantenimiento**. Para usarlo deben estar habilitados ese permiso y **Operaciones →
Mantenimiento**. Se agrega inicialmente la acción al rol Responsable de Recursos
Humanos, manteniendo el acceso al módulo tal como lo haya configurado el administrador.
La siembra usa el registro de recursos existente y respeta revocaciones posteriores,
incluso después de reiniciar o volver a ejecutar migraciones.

Para roles personalizados autorizados, **Nueva solicitud** permite informar título,
detalle, habitación o ubicación, categoría, prioridad y notas. La orden se registra
pendiente, sin técnico asignado, y su autor y fecha provienen de la sesión del servidor.
El formulario conserva los datos ante un error de guardado. Las habitaciones se
consultan mediante un endpoint de Mantenimiento que devuelve sólo identificador,
número, piso y estado; no requiere habilitar Planning o el catálogo general del PMS.

El permiso no habilita cambiar o borrar órdenes, asignar técnicos, cerrar tareas,
gestionar personal o preventivas, cargar costos ni bloquear habitaciones. El servidor
rechaza campos adicionales y verifica la existencia de la habitación. Los roles
históricos conservan su formulario y circuito existentes, incluidos sus bloqueos.
La nueva acción se inicializa habilitada para los roles históricos, conservando su
capacidad de creación anterior; el administrador puede revocarla expresamente.

No se cambian los permisos ya configurados de acceso a Mantenimiento, ni las
reservas, habitaciones ocupadas, cobros, facturas, Caja o legajos de RRHH.
