# Seguimiento comercial · Maran PMS

Presupuestos → Seguimiento comercial; acceso directo `/presupuestos/seguimiento`. Es una agenda manual compartida, independiente de las alertas operativas, novedades internas y presentes. En Maran se abre desde el botón de Presupuestos y desde cada presupuesto, huésped o reserva con permiso.

## Uso

Una consulta puede tener nombre y teléfono/correo sin crear un huésped. También puede vincularse a un huésped, reserva o presupuesto existente; se leen identidad y datos de contacto, nunca observaciones privadas, datos de tarjetas o información fiscal. El contacto libre del presupuesto se muestra para revisión, sin interpretar arbitrariamente un texto mixto como teléfono o correo. Hay accesos «Agregar seguimiento comercial» en huéspedes, presupuestos y detalle de reserva.

Nombre, interés, contacto, observación, responsable y próxima acción/fecha. Fecha y responsable son opcionales: lo que no tiene fecha se ve en «Sin próxima acción». Agenda: Vencidos, Para hoy (día de Argentina), Próximos, Sin próxima acción y Cerrados. Hay búsqueda y paginación. El historial conserva autor, fecha, contactos, cambios, cierres, reaperturas y preferencias, con paginación de los registros antiguos.

Registrar contacto guarda lo ocurrido y la próxima acción; no envía correos/WhatsApp ni concreta una venta. Cerrar distingue Concretado, No concretado y Cancelado. El resultado puede vincularse a una reserva o presupuesto, sin modificarlos. Los indicadores son cantidades globales de oportunidades y contactos registrados, no importes vendidos. No se atribuye el valor total de una reserva a una cena u otro adicional. No hay campañas, envíos ni tareas automáticos nuevos.

## Preferencias y duplicados

Se advierte suavemente sobre oportunidades abiertas del mismo huésped, correo normalizado o teléfono normalizado. Nunca se fusionan personas por nombre ni se exige eliminar el duplicado para continuar. La primera versión normaliza el teléfono quitando signos, sin adivinar país, prefijo o equivalencias entre números distintos.

Se reutiliza `hospitality_marketing_exclusions` para huéspedes (la base de Fechas especiales) y se amplía la identificación con preferencias por correo/teléfono para personas sin legajo. Se respetan coincidencias de correo y teléfono. Al vincular una consulta excluida a un huésped, la exclusión se conserva también en el circuito existente. Editar su contacto no borra silenciosamente un pedido previo. Rehabilitar requiere acción explícita y motivo. El aviso impide registrar un nuevo contacto comercial para esa persona; editar, conservar o cerrar su consulta y operar el PMS siguen disponibles. No se cambia el motor de campañas ni su envío.

## Permisos

- `sidebar:/presupuestos/seguimiento`: consultar agenda e historial completo.
- `sidebar:/presupuestos/seguimiento/nuevo`: cargar consultas, sin acceso automático a la cartera; acceso directo apto para un rol de carga solamente.
- `api:commercial:followup:manage`: editar, registrar contactos, gestionar preferencias y resultados; además requiere consulta de agenda.

Valores iniciales: Admin, Gerencia, Comercial y Responsable de Administración. No habilita por defecto a Recepción o SPA; esos accesos de carga pueden asignarse expresamente. Las revocaciones usan el catálogo existente y sobreviven al reinicio. Las rutas de lectura, búsqueda, consulta de envíos y escritura tienen control en servidor, no sólo en el botón. El auditor general filtra este módulo si falta permiso de consulta. Las respuestas privadas no se cachean.

## Integridad y continuidad

Tablas públicas aditivas: `commercial_opportunities`, `commercial_activities`, `commercial_contact_preferences`, `commercial_operations`. Las actividades y los resultados de envíos se agregan; no hay borrado de historial. El respaldo público dinámico existente incluye las tablas. No se crean otros pagos, saldos, facturas ni estados de presupuesto.

Cada envío tiene UUID y contenido fijo, con identidad del usuario. Escritura, actividad y resultado se confirman en la misma transacción. Respuesta perdida: la sesión del navegador conserva el envío por usuario y permite consultar sin reenviarlo o reintentar exactamente el original. La recarga nunca ejecuta un POST automáticamente. El plazo de espera de la interfaz es acotado y deja el intento conservado para consultar; no condiciona Caja, reservas ni otros módulos.

Las ediciones usan versión y bloqueo sólo del registro; una edición concurrente conserva el formulario y permite comparar la versión actual antes de adoptar su versión y guardar explícitamente los cambios. Los intentos distintos no se reutilizan entre usuarios. Los bloqueos de este módulo tienen espera acotada y no toman bloqueos financieros.

## Verificación

Pruebas de PostgreSQL con HTTP real: permisos separados, reintentos y propiedad de intentos, duplicados suaves, vínculo con presupuesto sin crear huésped, contacto separado de venta, cierre/reapertura, concurrencia, exclusiones existentes y conservación al cambiar contacto. Se comparan hashes completos de huéspedes, reservas, presupuestos, pagos, pagos grupales, Caja y facturas antes/después de cada caso.

Pruebas de interfaz: alta libre, aviso de duplicados, acceso de carga limitado, respuesta perdida y recarga, consulta sin POST y aislamiento por usuario. Revisión en Chromium con fixtures locales y tamaños 320/390/768/1440; nunca se crean oportunidades de prueba en el hotel real.
