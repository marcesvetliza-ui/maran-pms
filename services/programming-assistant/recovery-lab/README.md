# Recuperación aislada del punto actual del ensayo

Derivado de la recuperación anterior: restaura únicamente el archivo programado del 20/12/2026 18:00 UTC, de la revisión 755a427. Conserva la revisión histórica 946bf87 de la conversación anterior, el caso de guía fallido, el presupuesto y el registro de consumo sin convertirlos a una versión nueva.

La imagen ejecuta seis pruebas con PostgreSQL 18 antes de generar el runtime. El laboratorio permanece desactivado por defecto, restringido a su servicio conocido y una autorización con vencimiento. Sólo recibe credenciales READ_ONLY del bucket y la clave existente; no recibe conexión a la base original, claves de modelo ni de correo. El hijo usa PostgreSQL por socket Unix, HTTP por loopback y un bloqueo de conexiones externas.

La prueba no acredita una recuperación de snapshot nativo de Railway ni aceptación con proveedor real. Se retiran sus referencias, autorización y acceso al terminar.
