# Seguimiento comercial: Maran retirado, ensayo Xenia opcional

El 10/12/2026 se retiró esta función por pedido del usuario en Maran PMS y Xenia.
Se quitaron los accesos de Presupuestos, Huéspedes, Reservas y Hospitalidad, las
pantallas y el catálogo de permisos. Los permisos históricos no habilitan el
módulo. Las APIs anteriores de Maran y Xenia conservan la autenticación y devuelven 404 para todos
sus métodos y subrutas, incluso desde una pestaña que haya quedado abierta.

La reactivación autorizada del ensayo Xenia utiliza una capacidad, permisos y
rutas nuevos, sin reabrir estas rutas antiguas ni habilitar el módulo en Maran.
Ver `docs/xenia/commercial-followup.md` para su preparación y uso.

No se eliminan ni reescriben presupuestos, huéspedes, reservas, preferencias de
no contacto ni auditorías. En Maran, las tablas commercial_* se conservan
para respaldo e historial, sin consultas ni operaciones del módulo. El ensayo
Xenia habilitado utiliza sus propios registros y la API nueva documentada.
Las novedades internas, mantenimiento y el Costeador continúan independientes.
