# Novedades por área y dashboard personal — Xenia

Restaurant, SPA, Housekeeping y Mantenimiento incorporan un acceso a sus novedades. Recepción tiene además acceso permanente en la barra superior. La ventana ocupa casi toda la computadora y la pantalla del celular; conserva montada la pantalla de trabajo, con cierre visible y retorno de foco. No navega ni se abre automáticamente, y no se abre sobre otro diálogo de cobro o edición. Los formularios propios de Novedades siguen usando sus diálogos existentes.

La ventana reutiliza `InternalNews`, seleccionando el área inicial y poniendo la pizarra antes de los filtros. Hospitalidad conserva su vista central. Al crear una novedad desde un área, esa área queda seleccionada inicialmente y se pueden agregar otras autorizadas. No hay registros duplicados por módulo, confirmación de lectura obligatoria ni conexión con Caja. Los contadores compactos y el tablero comparten las mismas condiciones de fecha, visibilidad y pendientes anteriores en el servidor. Una falla de lectura no se presenta como un cero confirmado.

El dashboard permite elegir, ordenar, ocultar y restaurar un catálogo fijo de tarjetas. La preferencia pertenece al usuario autenticado y se guarda en `system_settings`, clave `dashboard:user:<id>`, categoría `user_preferences`. No requiere tablas ni migraciones nuevas. El endpoint no admite identidades en el cuerpo ni preferencias de otra cuenta. Las escrituras afectan únicamente esa preferencia. Ante un fallo de guardado, el editor conserva la selección; ante un fallo de lectura, el dashboard permite usar la distribución inicial autorizada.

El catálogo contempla pizarra, resumen del hotel, reservas online pendientes de asignar, llegadas, salidas, accesos rápidos, reservas recientes, estado de habitaciones, anulaciones, atención operativa, reservas de Restaurant y agenda de SPA. Las distribuciones iniciales de Restaurant y SPA priorizan sus servicios y novedades. El resto de usuarios recibe una selección según los accesos existentes. Ocupación, disponibilidad, alojados y desayunos se conservan como un bloque de resumen del hotel en esta primera versión; no se incorporan tamaños variables ni fórmulas libres.

Las tarjetas reutilizan permisos reales de los módulos, evaluados tanto en el cliente como en el servidor. No existe una lista paralela de roles autorizados. Las preferencias guardadas se filtran nuevamente al cambiar los permisos; los datos tienen claves de caché por usuario y rol. Las consultas esperan la distribución inicial y se habilitan sólo para tarjetas visibles. Los lectores de negocio son los métodos existentes de storage y la bandeja online existente: no se agregan cálculos financieros ni nuevos saldos. Los turnos y reservas de servicio se presentan como registros del día, incluyendo su estado; no se los denomina ventas ni pendientes por defecto.

## Validación

- Pruebas de interfaz: abrir/cerrar sin perder la comanda en preparación; filtro inicial por área; ausencia de acceso y solicitudes sin permiso; carga de tarjetas ocultas; guardar y conservar selección ante error; revocación de permisos.
- PostgreSQL local descartable: persistencia por cuenta, aislamiento de dos personas del mismo rol, rechazo de identidades inyectadas, revocación efectiva antes de leer datos y restauración. Contadores de novedades comparados con el tablero y comprobación de que no cambian los registros financieros.
- Regresiones del dashboard: acceso al formulario habitual de reservas, listado policial y cambio de fecha a medianoche argentina. Regresiones de Restaurant y Housekeeping y reglas de roles personalizados y piloto externo.
- Navegador local con API sintética: escritorio y celular, ventana, pizarra, editor, sin desbordamiento horizontal ni errores de JavaScript; ninguna operación financiera.

La entrega se integra únicamente en la rama piloto de Xenia. Los archivos del asistente y la rama main de Maran quedan fuera de este cambio.
