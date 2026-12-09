# Preparar la base de un futuro cliente de Xenia

La siguiente etapa disponible es la [preparación comercial de un PMS independiente](PREPARACION_COMERCIAL.md): habitaciones, tarifas, Caja de recepción y conceptos de consumo en una base limpia. El borrador continúa siendo planificación y no habilita operaciones ni acredita preparación productiva.

El circuito de estadías y Caja con configuración propia se comprueba en una [validación comercial separada con datos ficticios](VALIDACION_COMERCIAL.md). Conserva sus identidades y base de pruebas; la habilitación productiva continúa pendiente.

Primera entrega, preparada sobre `8a1fa0a925f47c5f94a840faf431a8e7361e09f6` en la rama aislada `feat/xenia-configurable-base-20261205`. Describe el código preparado; no acredita publicación ni habilitación comercial.

## Qué se prepara

La administración de Xenia puede definir un borrador reutilizable de módulos, región e integraciones sin elegir todavía un cliente. Cada futuro cliente conserva su organización, sus usuarios y sus hoteles; cada hotel tendrá su propia instalación del PMS y base operativa. No se requiere que los establecimientos pertenezcan al mismo dueño.

La nueva tarjeta **Administración → Base configurable** permite:

1. Nombrar el borrador y elegir los módulos previstos: Alojamiento, Restaurant, Spa, Eventos y Grupos. Alojamiento es el requisito del PMS independiente actual. Estadía y Caja se preparan como capacidad de operación de Alojamiento.
2. Revisar país, moneda y zona horaria. AR, ARS y America/Argentina/Buenos_Aires son valores iniciales de referencia; los códigos aceptados no demuestran compatibilidad fiscal o monetaria de otras regiones.
3. Indicar las integraciones previstas: ARCA, Channex, correo y asistente. No se solicitan contraseñas, conexiones ni claves privadas.
4. Pulsar **Revisar borrador**. El panel muestra el alcance QA comprobable de cada módulo y los datos y trabajos pendientes para una instalación comercial.
5. Pulsar **Descargar borrador** para conservar un archivo JSON. Cualquier edición invalida la revisión anterior y requiere revisar nuevamente antes de descargar.

El formulario no se guarda en el servidor ni en el almacenamiento del navegador. Una recarga o un cambio de cuenta lo descarta; descargarlo permite conservarlo. Esta entrega no incluye importación del archivo, una ficha privada de conexión, alta de cliente/hotel, asignación de permisos, activación de módulos ni despliegue. El alta independiente y la ficha QA existentes siguen siendo acciones separadas.

## Formato y controles

`shared/xeniaInstallationProfile.ts` define el formato versionado `schemaVersion: 1`, siempre `status: draft`. Cliente, hotel, identidad de instalación, direcciones y revisión de producto pueden quedar sin asignar. El identificador `installation.clientId` representa la instalación del PMS; no es el identificador de la organización comercial.

Los campos extra, credenciales, módulos desconocidos o repetidos, zonas horarias inválidas, direcciones con rutas o credenciales y la autoaprobación productiva se rechazan. ARCA requiere país AR. Las identidades introducidas en un archivo son datos de planificación: no acreditan pertenencia, permisos ni vinculación real. Completar todos los campos mantiene `readyForProduction: false` en el informe.

Las rutas `GET /api/admin/installation-profile` y `POST /api/admin/installation-profile/review` requieren administración global de plataforma. La revisión usa los controles existentes de sesión, origen y CSRF. El administrador de un cliente y sus colaboradores no reciben este acceso. Las respuestas no se almacenan en caché. Preparar un borrador no cambia tablas de negocio, auditorías o secretos de instalaciones; la sesión mantiene su funcionamiento habitual.

Las respuestas tardías se descartan si cambia el formulario o la identidad, incluso entre pestañas. La descarga contiene exclusivamente el perfil normalizado, sin un permiso de publicación o informe de aprobación.

## Qué sigue para la etapa comercial

El runtime de esta línea continúa aceptando únicamente `XENIA_PMS_MODE=qa`. Los módulos Restaurant, Spa, Eventos y Grupos en el borrador expresan alcance previsto; no habilitan su operación en QA. Seleccionar una integración tampoco la conecta. La demo completa y el PMS independiente QA tienen alcances diferentes.

La siguiente entrega debe implementar el perfil productivo del primer conjunto de módulos y probarlo en una instalación descartable. Antes del uso comercial aún hacen falta:

- vincular y verificar cliente, hotel, instalación y permisos mediante la central;
- promover una revisión común del producto con migraciones y procedimiento de reversión;
- resolver la continuidad cuando la central no está disponible, conservando revocaciones y separación entre clientes;
- comprobar restauración de base, PMS, archivos y configuración;
- completar recuperación de acceso, soporte acotado y auditable, monitoreo y costos por cliente;
- validar cada módulo e integración solicitada con las credenciales privadas del establecimiento que corresponda.

El borrador aporta una entrada común para esas tareas; no reemplaza sus comprobaciones. No es necesario automatizar contratación o cobro de licencias para esta primera preparación.

## Verificación reproducible

Con las dependencias existentes, PostgreSQL local y Chromium:

```bash
npm run xenia:check
npm run xenia:build
node --check server/xenia-control/public/app.js
npm run xenia:profiles:test
npm run xenia:profiles:browser
npm run xenia:test
npm run xenia:customers:test
npm run xenia:test:browser
npm run xenia:customers:browser
```

`XENIA_PG_BIN` y `XENIA_BROWSER_PATH` permiten indicar binarios locales; `XENIA_SCREENSHOT_DIR` conserva las capturas. Las pruebas usan clústeres PostgreSQL nuevos y descartables, sin aceptar URLs de hoteles en operación. No hacen llamadas a modelos ni proveedores externos. Los resultados ejecutados y el estado de publicación se registran en el recibo de esta entrega.

Para publicar esta tarjeta más adelante, sólo es necesario actualizar Xenia-Control en una revisión revisada: no requiere variables nuevas, predeploy adicional, migraciones, regenerar fichas ni actualizar los PMS existentes. Volver al panel anterior retira la tarjeta; los archivos descargados y los datos de los hoteles permanecen. La publicación y aceptación remota se realizan como una etapa explícita posterior.
