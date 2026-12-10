# Seguimiento comercial retirado

El 10/12/2026 se retiró esta función por pedido del usuario en Maran PMS y Xenia.
Se quitaron los accesos de Presupuestos, Huéspedes, Reservas y Hospitalidad, las
pantallas y el catálogo de permisos. Los permisos históricos no habilitan el
módulo. Las APIs anteriores de Maran y Xenia conservan la autenticación y devuelven 404 para todos
sus métodos y subrutas, incluso desde una pestaña que haya quedado abierta.

No se eliminan ni reescriben presupuestos, huéspedes, reservas, preferencias de
no contacto ni auditorías. Las tablas commercial_* y su esquema se conservan
para respaldo e historial; no se ofrecen consultas ni operaciones del módulo.
Las novedades internas, mantenimiento y el Costeador continúan independientes.
