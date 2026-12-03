# Roles personalizados y Responsable de Recursos Humanos

Esta entrega agrega **Nuevo rol** en Configuración → Permisos por Rol y deja registrado **Responsable de Recursos Humanos**. Se prepara para revisión antes de publicar. No asigna ese rol a personas ni modifica permisos o usuarios existentes.

## Crear un rol

1. Entrar como administrador en **Configuración → Permisos por Rol → Nuevo rol**.
2. Escribir un nombre y elegir permisos iniciales. También se puede crear sin accesos y completarlos después.
3. Confirmar **Crear rol**. La matriz queda filtrada al nuevo rol; **Mostrar rol → Todos los roles** vuelve a la matriz completa.
4. En **Configuración → Usuarios**, crear o editar la cuenta y elegir el rol por su nombre. El catálogo incluye los roles anteriores y los nuevos.

Cada rol tiene una clave interna independiente e inmutable. El nombre no le da privilegios de un rol preexistente ni herencia de administrador. No se copian permisos de otros roles. Crear nombres duplicados o reservados se rechaza; no hay eliminación o renombrado de los roles originales.

Los permisos cambian para todos los usuarios del rol seleccionado, como en la matriz actual. La gestión de roles, de usuarios y de la configuración general permanece reservada al administrador; los roles nuevos no pueden otorgarse esas funciones. Las áreas conservan además sus controles específicos. Los roles nuevos no heredan accesos de los endpoints antiguos que sólo exigían una sesión; el servidor restringe sus rutas y el cliente su navegación a los módulos habilitados.

## Rol de RRHH

Se registra una sola vez con acceso al módulo y a sus once permisos: consulta, edición de legajos/novedades/documentación/contratos, aprobación de solicitudes, exportación, información confidencial, todos los colaboradores, configuración de requisitos y alcances, respaldo privado, consulta de asistencia, operación de turnos/fichadas y aprobación de correcciones.

La ampliación de Mantenimiento agrega **Crear solicitudes de mantenimiento** como acción inicial del rol. Su uso requiere además el acceso a **Operaciones → Mantenimiento**, que se conserva según lo configurado por el administrador. No habilita bloqueos, asignaciones, cambios de estado ni costos; ver [Solicitudes de mantenimiento](maintenance-request-permissions.md).

Su configuración inicial no incluye Caja, reservas, facturación ni administración de usuarios/roles. Al iniciar sesión abre el dashboard de RRHH. Un rol nuevo sin un módulo habilitado muestra un aviso de acceso pendiente y no abre el dashboard general por defecto.

Asignar este rol no otorga la condición de mozo ni modifica asignaciones de Housekeeping/Mantenimiento. Para limitar a una persona a un sector, quitar el acceso global de su rol y definir su alcance en RRHH → Configuración, o crear un rol de consulta específico.

## Persistencia y compatibilidad

Los roles nuevos se guardan en `custom_user_roles` del esquema público. Los permisos siguen en `role_permissions`, sin cambiar claves de roles existentes. El backup general incluye automáticamente el nuevo catálogo junto con usuarios y permisos; los legajos y datos de RRHH mantienen su respaldo privado.

La siembra de Responsable de Recursos Humanos sólo entrega permisos al insertar el rol por primera vez. Una revocación posterior no se repone en reinicios o despliegues. No se alteran los guards de administrador ni se convierte un rol personalizado en uno de los roles originales por comparación de nombres.

## Alcance y verificaciones

El circuito completo de alta, asignación y operación queda verificado para RRHH. Los roles personalizados de otras áreas conservan las restricciones históricas de cada endpoint: habilitar un módulo no reemplaza permisos de acciones ni convierte al usuario en uno de los roles fijos que algunas operaciones antiguas todavía exigen. Esta entrega no reescribe esos controles del PMS.

Verificaciones locales: tipos TypeScript, compilación, lint de fechas, 14 controles de workflows, 57 pruebas de cliente (sesión, permisos, RRHH y grupos), suite de servidor de 1.490 casos y circuito de reservas de 9 casos con autenticación real. La suite general tuvo un fixture PDF ausente por el checkout parcial; se restauró y sus 5 casos pasaron al reejecutarse. En Chromium se verificó creación con permisos elegidos, selector de usuarios, entrada directa al dashboard de RRHH y rechazo de navegación a facturación, sin errores de página.

La integración nueva comprueba 6 casos contra un PostgreSQL local descartable: creación, duplicados y entradas manipuladas; asignación y login reales; altas de legajos y contratos; aislamiento de Caja/facturación/usuarios y conservación de revocaciones y permisos anteriores. También corre en CI mediante `script/test-custom-user-roles.mjs`. Para repetirla, definir explícitamente `CUSTOM_ROLES_TEST_ADMIN_URL` con un PostgreSQL **local de pruebas** y ejecutar `node script/test-custom-user-roles.mjs`. El script crea, migra y elimina exclusivamente una base nueva `custom_roles_test_<id>`; nunca toma la conexión ambiental de la aplicación para elegir qué base eliminar.

No se ejecutaron migraciones ni cambios de usuarios o permisos en producción durante esta revisión.
