# Preparación comercial de un PMS independiente

La etapa `commercial_setup` ofrece una instalación limpia para configurar habitaciones, tipos, tarifas, Caja de recepción y conceptos de consumo de un cliente independiente. Cada establecimiento tiene su base, identidad y origen propios. Todavía **no habilita la operación comercial del hotel**: reservas, huéspedes operativos, estadías, apertura/cierre de turnos, consumos, cobros e integraciones siguen bloqueados. No convierte una instalación QA ni establece `readyForProduction=true`.

## Uso desde Xenia

1. La administración de Xenia registra el cliente y su establecimiento independiente, con Alojamiento. Si todavía no hay un hotel definido, se conserva el borrador configurable; no hace falta crear uno ficticio en el panel real.
2. En la conexión del PMS de ese nuevo establecimiento, elegir **PMS independiente → Preparación comercial**. Usar un subdominio exclusivo como `hotel-nuevo.xeniapms.com`. Los dominios del panel, la demo y el correo están reservados. Las plantillas Aurora/Brisa conservan su modo QA y sus direcciones de pruebas.
3. Generar la ficha privada. Incluye `XENIA_PMS_MODE=commercial_setup`, `XENIA_PMS_TEMPLATE=custom` y `XENIA_PMS_OPERATIONS_ENABLED=false`. El modo queda fijado al emitir la primera ficha y no se cambia generando otra. Nunca publicar la ficha ni sus secretos.
4. Preparar una base PostgreSQL nueva y exclusiva y un servicio del PMS con la imagen/revisión aprobada para esta entrega. Usar `Dockerfile.xenia-pms` y `railway.xenia-pms.json`; su preparación explícita valida identidad y esquema. Conservar separados el panel, la base y los secretos de cada establecimiento. No restaurar una base QA o de otro cliente sobre esta instalación.
5. El PMS confirma con el panel su identidad, base, modo y revisión. El administrador del cliente entra por **Configurar establecimiento** y usa Habitaciones, Tarifas y **Preparar recepción**. La pantalla indica **Preparación comercial**. Recepción y otros perfiles operativos todavía no ingresan a esta etapa.

En **Preparar recepción**, el administrador define el nombre de su Caja de recepción y de uno a tres turnos diarios. Guardar configura una única Caja de recepción; no abre un turno ni registra un saldo inicial. El enlace **Configurar conceptos de consumo** abre el catálogo de Habitaciones para crear, editar, deshabilitar o eliminar conceptos sin uso, con sus precios y categorías. Guardar un concepto no carga consumos a reservas. No se habilitan otras cajas ni medios de cobro externos.

No se cargan habitaciones, tarifas, huéspedes, reservas, usuarios, conceptos ni cajas demostrativas. El nombre proviene del alta del establecimiento; dirección, teléfono y correo quedan vacíos. Se conserva sólo el catálogo básico de cama Matrimonial. La configuración creada por la persona queda guardada tras recargar y repetir la preparación conserva los datos.

## Garantías y compatibilidad

- La base fija propiedad, cliente de instalación, identidad de instancia y modo. La preparación rechaza identidades cruzadas y cambios QA ↔ comercial por variables. Al actualizar expresamente una base QA anterior se agrega su modo QA sin cambiar su instancia ni sus registros.
- La migración central versión 2 es aditiva y mantiene intacta la versión 1. Fija el modo de cada conexión y evita que dos instalaciones declaren la misma instancia de base, incluso ante confirmaciones concurrentes. Un conflicto se rechaza; no se repara borrando o reasignando datos.
- El canal de preparación comercial exige modo y revisión en las llamadas autenticadas del PMS. La revisión debe coincidir con la última confirmación de preparación. Un servidor antiguo que omite ese protocolo no obtiene acceso a una instalación comercial. Los clientes QA existentes conservan su protocolo.
- El SSO conserva PKCE, códigos de un uso, sesiones por origen, comprobación central en cada petición y revocación. El cliente administra sólo sus establecimientos; el modo de preparación restringe el acceso a su administrador y a la administración general de Xenia.
- El servidor permite únicamente las escrituras de habitaciones, tipos, tarifas y los catálogos de preparación de recepción. Nombre de Caja, turnos y conceptos tienen validación estricta; no aceptan identidades, movimientos o campos operativos. La preparación explícita concede una vez los nuevos permisos de configuración al administrador local; repetirla respeta las revocaciones posteriores y conserva los valores cargados. Un administrador tampoco puede registrar reservas, cobros, comprobantes, consumos o cambios de usuarios desde este perfil. El menú y el aviso de contexto presentan ese alcance.

`active` en el catálogo central confirma la conexión del PMS; no certifica disponibilidad comercial. El perfil compartido y la salud del PMS conservan `readyForProduction=false`. Las pruebas locales y de CI usan exclusivamente clústeres descartables, empresas sintéticas y navegador; no activan un establecimiento real.

## Publicación y siguientes etapas

La siguiente etapa de pruebas disponible es [Validación comercial con configuración propia](VALIDACION_COMERCIAL.md). Usa otra instalación y base, datos ficticios y un dominio QA; no convierte esta preparación ni habilita operaciones productivas.

El panel se publica por `release/xenia-control`, con la preparación explícita de `railway.xenia-control.json` antes de iniciar. Su salud incluye la revisión congelada al compilar para comprobar la versión desplegada. La rama de producto `release/xenia-pms-preparation`, creada al publicar esta entrega, se reserva para nuevas preparaciones; no reemplaza las ramas que ejecutan Aurora, Brisa o la demo del asistente.

Una futura habilitación operativa requiere una migración y una versión compatibles, con revisión humana. No se resuelve cambiando `commercial_setup` por `qa` o activando operaciones por variables. Quedan pendientes la operación comercial de estadías y Caja, la configuración y validación de medios de cobro, el catálogo de revisiones aprobadas, la actualización/reversión compatible, la restauración de base/archivos/configuración, la continuidad ante caída del panel y la validación de soporte/monitoreo. Fiscalidad, canales, correo y asistente se incorporarán por instalación con sus permisos y límites.
