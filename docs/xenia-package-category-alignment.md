# Paquetes de reservas con upgrade en Xenia

Este lote parte de `e7f09758fce99fe214b77d65f2bdaec05f37eeea` y adapta la selección de categoría de Maran `e06355a55dbccea0da4d5d0e440d86c2e483b2ae`. Una reserva alojada en una categoría superior por upgrade debe conservar la categoría contratada al revisar y confirmar un paquete. Antes se elegía el precio de la habitación asignada y se evaluaba contra esa misma categoría la disponibilidad del paquete.

## Alcance

Para un upgrade con categoría original guardada se utiliza `originalRoomTypeId`. En las demás reservas se conserva `roomTypeId`, incluido el comportamiento anterior de upgrades antiguos sin categoría original. La misma elección se usa para buscar la tarifa y comprobar la categoría permitida por el paquete. Se conservan la distribución exacta de centavos entre noches, la vigencia, la duración, los vouchers, la revisión de precios, los bloqueos fiscales y los permisos.

Por ejemplo, con una categoría contratada de $265.000 y una habitación asignada de $340.000, la vista previa y la confirmación usan $265.000. Aplicar el paquete conserva habitación, categorías, fechas y condición de upgrade; la selección permanece en el marcador de notas existente. No se añade una asociación estructurada nueva de paquete a la reserva.

## Evidencia automatizada

Las pruebas del cálculo real agregan cinco escenarios: precio de la categoría contratada, paquete restringido a esa categoría, rechazo de un paquete limitado a la categoría asignada, reserva sin upgrade y upgrade antiguo sin categoría original. Contra la versión anterior fallan tres y aprueban diez; con la corrección deben aprobar los trece.

La aceptación de `commercial_validation` ejecuta el PMS compilado con una sesión real obtenida desde la central. Usa exclusivamente el clúster Unix local descartable que crea `customer.integration.test.ts` y datos ficticios. Configura un catálogo de prueba con precios diferentes para las dos categorías, crea la reserva por la API normal y abre el editor nativo:

1. La revisión muestra el total de la categoría contratada y no guarda cambios.
2. Un cambio del catálogo después de revisar rechaza la confirmación completa y permite volver a revisar.
3. La confirmación guarda el total y las noches, conserva el upgrade y deja disponible el paquete elegido después de recargar.
4. Repetir la petición con la revisión anterior devuelve conflicto sin duplicar el historial.
5. Pagos, movimientos de Caja, facturas y otros cargos permanecen iguales; la huella del esquema de la instalación se conserva.

El circuito anterior de estadía, Caja, permisos y agotamiento de consultas se mantiene. El lote no cambia el diseño ni requiere credenciales o bases operativas para sus pruebas.

## Compatibilidad y siguientes lotes

El esquema y su huella no cambian: una instalación existente puede conservar su validación de identidad. La asociación estructurada de paquetes, sus inclusiones y los precios por ocupación de Maran dependen de cambios de esquema y deben incorporarse mediante una migración explícita, probada con instalaciones nuevas y existentes, recuperación y compatibilidad del productor de respaldos. No corresponde copiar esas tablas o actualizar la huella de una base existente para omitir esa migración.

La propuesta se revisa sobre `integrate/xenia-reception-20261219`. No acredita que todos los cambios de reservas, tarifas y Caja estén integrados ni cambia una instalación de ensayo a producción comercial.
