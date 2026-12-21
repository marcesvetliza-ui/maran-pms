# Seguimiento de consultas y presupuestos — prueba exclusiva Xenia

Reactivación solicitada por el propietario después de la alineación del núcleo. Maran mantiene el módulo retirado y sus rutas antiguas devuelven 404. El servicio privado del asistente, la central y otras instalaciones no se activan por esta entrega.

## Uso

En el PMS del ensayo: **Comercial → Seguimiento comercial**. La agenda reúne Vencidos, Para hoy, Próximos, Sin próxima acción y Cerrados. Se puede registrar una consulta, responsable, próxima acción y fecha, anotar contactos, consultar historial y cerrar o reabrir el seguimiento. Los accesos desde presupuestos, huéspedes y reservas permiten vincular la consulta sin recrear esos registros. Se conservan pedidos de no contacto y controles de duplicados.

La función registra seguimiento; no envía mensajes automáticamente ni genera reservas, facturas, cobros o movimientos de stock. El ensayo continúa con datos ficticios y sin proveedores fiscales habilitados.

## Activación por instalación

- Flag servidor `XENIA_PMS_COMMERCIAL_FOLLOWUP_ENABLED=true`, predeterminado false.
- Sólo admite una instalación Xenia `custom`, modo `commercial_validation`, operaciones y módulos comerciales preparados.
- La preparación de arranque valida la vinculación de la base y el estado de recuperación. Bajo transacción y bloqueo de recuperación prepara exclusivamente las tablas adicionales del seguimiento, sin reemplazar registros existentes. Una base congelada no recibe esta preparación.
- El marcador `xenia_pms.commercial_followup_schema` identifica el esquema aprobado. Si encuentra una estructura incompatible, falla sin convertir datos silenciosamente.
- Las tablas `commercial_*` y los pedidos de no contacto existentes se conservan en la base del establecimiento. No se copian datos entre Maran, la demostración antigua o el ensayo.
- Permisos nuevos: `sidebar:/xenia/commercial-followup`, `sidebar:/xenia/commercial-followup/new` y `api:xenia:commercial-followup:manage`. El primer seed local contempla administrador, responsable y recepción; con perfiles operativos preparados, jefe de recepción, comercial y administración. Las revocaciones posteriores se conservan.
- La API nueva es `/api/xenia/commercial-followup`. Exige sesión, establecimiento verificado, capacidad activa y permiso nativo. Respeta el bloqueo de recuperación y el control de origen en escrituras. Las rutas `/api/commercial-followup` y `/api/hospitality/commercial` continúan retiradas.
- La interfaz exige build Xenia y capacidad del servidor; un permiso histórico o una URL escrita a mano no activa la función en Maran.

## Conservación y desactivación

Apagar el flag oculta el módulo y deniega sus operaciones; conserva tablas, consultas, historial y preferencias. Reencenderlo no repone permisos revocados ni reemplaza datos. Las tablas quedan bajo la protección de escritura y las copias lógicas completas de la instalación. La activación de una copia recuperada exige que el esquema del seguimiento esté preparado cuando esa capacidad esté habilitada.

Las pruebas cubren consultas y operaciones HTTP sobre PostgreSQL descartable, separación por propiedad, esquema alterado, preparación repetida, revocaciones, exclusiones de contacto, ausencia de cambios financieros, recuperación y ausencia de acceso en la interfaz Maran. La publicación y su evidencia exacta se registran en la PR.
