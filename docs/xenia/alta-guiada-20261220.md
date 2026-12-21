# Continuar el alta desde su paso pendiente

La central distingue el catálogo, la administración del cliente, la conexión y la confirmación real del PMS. El enlace de continuación conduce al primer paso pendiente:

- Si falta la administración, abre su formulario y elige el cliente del establecimiento. No crea la cuenta por sí solo.
- Si falta la conexión, abre la ficha del PMS. La generación sigue siendo una acción explícita del administrador.
- Si ya existe la conexión y falta confirmar la instalación, permite actualizar la comprobación mediante lectura. No genera otra ficha ni rota secretos o sesiones.
- Si los cuatro hechos están confirmados, conserva el ingreso al establecimiento para su validación.

El alta de una cuenta administradora actualiza también la comprobación de la propiedad seleccionada. Los cambios de propiedad o de sesión invalidan respuestas anteriores. La vista conserva el diseño de Xenia y los controles de autoridad del servidor.

Verificación local: navegador Chromium con formularios nativos, un cliente y PMS sintéticos y PostgreSQL descartable; progreso 1/4, 2/4 y 3/4; selección del cliente correcto; actualización sin cambio del secreto, revisión ni instancia. También se ejecutó la suite de alta y vinculación. Siete pruebas pasaron. No se conectaron bases operativas ni se crearon recursos Railway durante estas pruebas.

Este cambio guía el proceso existente. La creación automática de servicios, bases y DNS desde la central continúa pendiente; tampoco certifica backups, recuperación, fiscalidad ni aptitud productiva de un nuevo establecimiento.
