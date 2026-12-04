# Precios de paquetes por categoría y ocupación

En **Paquetes → Crear o Editar → Tarifas por Tipo de Habitación**, cada categoría conserva su precio general (precio base más monto extra). Al desplegar **Precios por ocupación (opcional)** se pueden cargar totales distintos para una, dos o más personas, hasta la capacidad configurada de la categoría.

Cada importe corresponde al paquete completo para una habitación, con IVA incluido: **no se multiplica por la cantidad de personas ni por las noches**. Una ocupación sin importe usa el precio general de esa categoría; una categoría sin fila usa el precio base. Un cero explícito es un precio configurado. Borrar un importe vuelve al precio general.

Una reserva nueva toma la categoría a cobrar y la cantidad de huéspedes (incluidos los acompañantes seleccionados). En un upgrade se conserva la categoría de cobro original. Cambiar la ocupación de un borrador actualiza su precio; cambiar el catálogo o los huéspedes de una reserva ya guardada no reemplaza el importe acordado. El cambio explícito de paquete de una reserva con tarifas por noche mantiene la vista previa, confirmación y auditoría existentes, utilizando la ocupación guardada.

Los precios generales y las reservas anteriores se conservan. La migración agrega únicamente `package_room_prices.occupancy_prices`, un mapa JSON de ocupación a importe decimal con valor predeterminado `{}`. Duplicar un paquete copia precios generales, extras y precios por ocupación. El formulario guarda el paquete, servicios y tarifas en una transacción, conservando los identificadores de las filas existentes.

Validación: pruebas de resolución y normalización, creación/edición del formulario, reservas nuevas y existentes, propuestas por noche y PostgreSQL real (migración repetible, compatibilidad de API, duplicación y reversión de guardado completo ante errores).
