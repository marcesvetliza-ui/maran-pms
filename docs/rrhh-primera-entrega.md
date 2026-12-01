# Recursos Humanos · Legajos, novedades y documentación

RRHH se abre desde **Operaciones → Recursos Humanos**. Esta entrega cubre legajos, solicitudes y seguimiento administrativo. El PMS conserva las asignaciones de Housekeeping y Mantenimiento por separado. Una cuenta del PMS es opcional para tener legajo.

## Empezar

1. En **Colaboradores → Nuevo colaborador**, cargá número de legajo, nombre, apellido y sector. La vigencia comienza en el día actual, editable en **Datos laborales**. Los demás datos pueden completarse después.
2. Abrí el legajo para consultar **Datos**, **Novedades**, **Documentación**, **Historial** y **Vínculos**. El padrón permite filtrar por nombre o legajo, sector, modalidad y estado.
3. Usá **Vínculos** para elegir una cuenta del PMS, un registro de Housekeeping o de Mantenimiento. El vínculo distingue los registros de origen, queda auditado y puede quitarse. No asigna permisos, no crea cuentas ni modifica los registros o tareas operativas.
4. Para dar de baja, editá el legajo y completá el campo **Baja**. El identificador y los registros asociados se mantienen. Se bloquean nuevas novedades, presentaciones, vínculos y aprobaciones. Se permite cerrar seguimientos ya abiertos o rechazar solicitudes pendientes. Quitar la fecha para reincorporar exige acceso global y edición.
5. En **Pendientes**, filtrá por colaborador, sector, estado laboral, modalidad y estado del pendiente. Entrá al legajo desde su nombre. Se muestran solicitudes pendientes, seguimientos con revisión y requisitos faltantes o vencidos/próximos a vencer.

### Identidad y vigencias

- UUID interno estable. El número de legajo se normaliza a mayúsculas y es único, incluso en bajas.
- DNI opcional de 7 u 8 dígitos, normalizado a 8. CUIL opcional de persona física, con comprobación de estructura y dígito verificador. Si se informan ambos, deben coincidir. Compartir número de documento entre dos legajos se rechaza aunque un registro informe solo CUIL y otro solo DNI. La validación es local, sin una consulta de identidad externa.
- Los nombres pueden repetirse. No hay fusión automática ni borrado de colaboradores.
- La vigencia registra la fecha desde la que aplica el cambio. Se aceptan correcciones desde la última vigencia registrada. Las fechas de ingreso, baja o vigencia futuras quedan fuera de esta etapa. El historial guarda un resumen de los datos laborales vigentes, actor y fecha. Las ediciones simultáneas detectan una versión desactualizada y devuelven un conflicto. El formulario conserva en memoria el borrador original ante recargas, fallas temporales y cambios de pestaña del legajo; avisa si otra persona lo actualizó y no sobrescribe su versión.
- DNI/CUIL, domicilio, contactos, nacimiento y emergencia requieren permiso confidencial. El historial guarda el hecho de una edición privada sin copiar sus valores.

## Novedades y documentación

| Registro | Estados | Operación |
|---|---|---|
| Anotación | Registrada → Cerrada | Edición de RRHH registra y cierra el seguimiento. |
| Solicitud | Pendiente → Aprobada o Rechazada | Aprobación de RRHH decide; el rechazo pide motivo. Una solicitud aprobada puede cerrarse con edición. |
| Requisito documental | Pendiente, presentado, por vencer o vencido | Se calcula por última presentación vigente y vencimiento. Aviso próximo hasta 30 días inclusive. |

Las novedades guardan tipo, período, descripción, responsable y próxima revisión. Certificados y licencias son confidenciales por regla del servidor. Marcá como confidencial cualquier registro con información médica, salarial u otra nota reservada y usá un requisito confidencial si se trata de documentación médica. En campos ordinarios, usá referencias administrativas sin esos datos. No hay un campo de remuneraciones ni un circuito de liquidación. Aprobar una solicitud no modifica saldos, vacaciones, asistencia, pagos ni Caja.

En **Configuración → Requisitos documentales**, definí nombre, alcance opcional por sector y modalidad y si es confidencial. Desde cada legajo se registran presentaciones renovables. Para cambiar un requisito, desactivá el anterior y creá uno nuevo. Las presentaciones históricas quedan visibles para quien tenga permiso. La baja no borra sus presentaciones.

La carga de adjuntos está deshabilitada. Para incorporarla se requiere almacenamiento de objetos privado y durable, definición de retención y borrado, controles de tipo y tamaño, análisis de archivos, y un endpoint que valide sesión, permisos de confidencialidad y alcance en cada descarga. El disco del proceso y los enlaces públicos se excluyen del diseño.

## Permisos y privacidad

En **Configuración → Permisos por Rol**, buscá la sección **Recursos Humanos**. En el alta inicial se habilitan las claves para el rol administrador. Los roles operativos necesitan habilitación explícita.

| Permiso | Uso |
|---|---|
| Consultar legajos | Abre RRHH y habilita lectura del alcance autorizado. Es requisito para las demás acciones. |
| Editar RRHH | Alta y cambios, novedades, seguimiento y presentaciones. Los vínculos requieren también alcance global. |
| Aprobar solicitudes | Aprobar o rechazar solicitudes dentro del alcance. |
| Exportar padrón | CSV de legajo, nombre, sector, modalidad y estado, con filtros y alcance. Omite datos personales reservados. |
| Acceder a datos confidenciales | Datos personales, novedades y requisitos confidenciales dentro del alcance. |
| Acceder a todos los colaboradores | Alcance global. Reservar a los roles autorizados a ver todo el padrón. |
| Configurar RRHH y alcances | Con acceso global, habilita requisitos y alcance por usuario. La auditoría reciente requiere además permiso confidencial. |
| Ejecutar respaldo privado de RRHH | Con consulta, acceso global y confidencial, permite generar y verificar una copia cifrada en el almacenamiento persistente configurado. |

Un responsable de sector normalmente necesita **Consultar**, opcionalmente **Editar** o **Aprobar**, y un alcance explícito. En **RRHH → Configuración → Alcances por usuario**, asigná sectores y/o colaboradores. Ambos conjuntos se suman. Sin alcance ni permiso global, el padrón está vacío. Un responsable limitado puede seleccionarse a sí mismo para nuevos seguimientos, y puede conservar un responsable previamente asignado al modificar el legajo. Dar de alta personas exige alcance al sector de destino. Transferir de sector exige autorización al destino. La vinculación a una cuenta y el permiso para ver legajos son configuraciones independientes.

El servidor valida los permisos y el alcance. La API marca las respuestas como no almacenables en caché, los cuerpos JSON de RRHH quedan fuera del log general, y la auditoría del módulo guarda metadatos y cambios laborales en su propio esquema. La exportación CSV queda registrada.

### Migración y respaldo

`server/hr/schema.ts` contiene la migración incremental e idempotente, ejecutada por `runMigrations` y el bootstrap de CI. Crea el esquema `hr_private` con tablas exclusivas de RRHH y revoca el acceso de `PUBLIC`. El rol técnico del PMS necesita poder crear el esquema en el primer arranque de revisión. La migración no importa personal ni modifica tablas operativas. El catálogo existente inicializa los permisos de RRHH sin sobrescribir permisos previamente configurados.

El backup general del PMS exporta el esquema `public` y puede enviarse por correo. RRHH tiene un circuito independiente de copias cifradas y prueba de restauración de sus siete tablas. Antes de habilitar datos reales, configurar su volumen persistente privado y su clave de recuperación según [Respaldo privado de RRHH](rrhh-respaldo-privado.md). La API impide escrituras de RRHH mientras no exista una copia reciente guardada y verificada; los demás módulos no cambian. La recuperación exige un destino RRHH vacío y las cuentas del PMS conciliadas. Revisar también el respaldo externo del volumen, la custodia separada de claves y la retención laboral.

## Próximas etapas

- **Turnos.** Incorporar reglas de horario previsto con vigencia por persona y sector. Modelar intervalos locales, cruces de medianoche, rotación y múltiples tramos para turnos cortados.
- **Asistencia.** Persistir fichadas originales de forma inmutable con fecha, hora, origen y referencia externa. Guardar correcciones como eventos separados con actor, motivo, aprobación y referencia a la ficha. Distinguir horario previsto, tiempo registrado, tiempo computado y novedades aprobadas.
- **Importación y fichador.** Inventariar marca/modelo, programa, formato de exportación y zona horaria. Empezar con un archivo de prueba sanitizado y una importación con vista previa, filas rechazadas e idempotencia por fuente/referencia. El dispositivo USB y el software existente quedan fuera de esta entrega.
- **Cierres y estudio.** Guardar un cierre mensual versionado con diferencias, aprobaciones, reapertura auditada y exportación específica al estudio. Validar formato y tratamiento de correcciones antes de automatizar.
- Se difieren liquidación, trámites oficiales, recibos firmados, tratamiento biométrico y decisiones automatizadas. Las tareas del PMS no generan fichadas.

## Evidencia de revisión

- Base de GitHub al iniciar: `origin/main` en `8b96c51b`. Se instaló el lockfile de esa revisión para la validación final.
- PostgreSQL 16 descartable y local. Migración aplicada en una base vacía y repetida. Pasaron 25 pruebas de RRHH y circuitos existentes de Housekeeping. RRHH cubre autenticación, alcance por sector/persona, confidencialidad, exportación, identidad, duplicados, ediciones concurrentes, baja, estados, vínculos y seguimiento documental.
- Dos pruebas de interfaz de RRHH y smoke en Chromium headless con datos sintéticos a 1440 y 820 píxeles. Se verificó el alta mínima, el paso al legajo y la indicación de adjuntos deshabilitados.
- Los controles del repositorio y el estado de la suite general se detallan en la descripción de la PR. Las pruebas usan datos sintéticos y la base local del contenedor.

### Correcciones preparadas para revisión

- Integración de la primera entrega sobre `main` en `35f8e9a5`, conservando la corrección de navegación de Grupos. Sin despliegue ni cambios de configuración en producción.
- TypeScript, compilación de producción, control de fechas y `git diff --check` correctos. La herramienta compilada de recuperación verificó una copia real de la base local.
- Verificados 1.488 casos de servidor. La ejecución general tuvo un único fallo por un PDF de prueba excluido del checkout parcial; se repuso el archivo versionado y pasaron los cinco casos de ese archivo sin modificar las pruebas.
- Pasaron 64 pruebas de interfaz de RRHH, sesión y Grupos; 48 pruebas PostgreSQL de RRHH, respaldos y Housekeeping; y nueve del circuito de reservas con autenticación real en una base descartable. La comprobación adicional de rutas públicas mediante enlaces simbólicos pasó junto con los siete casos de respaldo.
- Chromium, escritorio y tablet: edición conservada ante errores temporales, actualizaciones concurrentes y cambio de pestaña; envío efectivo del formulario con su versión original. Sin escrituras automáticas de datos del colaborador.
- Recuperación comprobada con las siete tablas pobladas, rechazo de clave incorrecta, archivo alterado, destino no vacío y cuentas incompatibles. Los ensayos usan datos sintéticos locales; no prueban el montaje persistente ni los secretos de producción, que deben configurarse antes del uso real.
