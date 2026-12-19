# Integración del núcleo de Maran y Xenia

El PMS comparte funciones y correcciones. La marca, el diseño configurable, los datos, los usuarios, las credenciales y la configuración pertenecen a cada propiedad. El asistente y el seguimiento comercial de Xenia son extensiones; Grupos, empresas, agencias, presupuestos y cuentas corrientes forman parte del PMS común.

## Referencias y alcance

- Maran: `e06355a55dbccea0da4d5d0e440d86c2e483b2ae`, con la corrección de historial de PR #367 (`3d54f9bb1f162847737f60cf327cdc0368f7c0c7`).
- Xenia: `74df5f98b337ab3889aff94340c8d6c441126328`, incluyendo la preparación de precios por categoría contratada de PR #368 y el criterio de paridad de PR #369.
- Ancestro común: `8a6e98cb46830ca3199277bfbc6a5445f53e6da1`.

Se integra el árbol completo de código, pruebas y migraciones. No se reemplazan datos de establecimientos por los de Maran. La integración conserva el arranque independiente de Maran y el acceso de Xenia mediante la central, la separación entre propiedades, la revocación de sesiones y las restricciones de los perfiles de ensayo existentes.

**Integrar el código no habilita automáticamente todos los módulos en Xenia.** El ensayo mantiene sus perfiles `qa`, `commercial_setup` y `commercial_validation`. El arranque completo de módulos, sus permisos por área y sus integraciones deben prepararse y comprobarse antes de habilitarlos. `readyForProduction` continúa en `false`.

Las rutinas completas `runMigrations()` y `seedDatabase()` contienen importaciones y reparaciones históricas propias de Maran. No se ejecutan sobre bases de otras propiedades. Los trabajadores de correo, Channex, cobros externos y emisión fiscal tampoco se activan en el ensayo.

## Actualización explícita de instalaciones existentes

El modelo anterior tiene el digest `b1a5096d7e566a7ea6e1acea00ba12aff4fcd2386cbe9f5dea7485f320c5f881`. El nuevo modelo exportado tiene `0fbadb57104f329d4af43246b502ae4897768a7f12ad2e2af17df5eb0c4c7b44`.

La transición `20261219-shared-core-model-v1` agrega 34 columnas y la tabla de reubicaciones, y hace opcionales tres puntuaciones de encuesta. No borra ni reasigna registros. Conserva plantillas configuradas, identidades, contraseñas, roles y permisos revocados. Los nuevos valores por defecto no sustituyen la configuración ya guardada.

Las dependencias compartidas de reservas y cobros se preparan desde sus mismas constantes SQL: contador de referencias, identidad de reintentos de cobro, liberación de asignaciones grupales, trazabilidad de anticipos personales, diario de facturación y rectificaciones de tarjeta. No se importan saldos ni catálogos de Maran. Los códigos importados se conservan y un contador existente no se reinicia.

El digest inicial de `xenia_pms.installation` permanece inmutable. `xenia_pms.core_model_upgrades` registra la transición de origen a destino y su digest; `xenia_pms.common_runtime_schema` registra las dependencias de arranque. Se comprueban los tipos y nulabilidad de las columnas y la presencia de las dependencias físicas. Un registro de migración por sí solo no permite omitir esas comprobaciones. El arranque y `/healthz` comprueban la preparación del núcleo.

### Ejecución operativa

El ejecutor temporal se configura mediante los ajustes del servicio en Railway: imagen `Dockerfile.xenia-pms`, comando inicial de vista previa, lista de predeploy vacía, sin cron y sin reinicio automático. La API actual rechaza seleccionar nuevos archivos legacy `railway.json`; se verifican los ajustes efectivos del servicio antes de desplegar el ejecutor. Los comandos de preparación del PMS activo no se usan como predeploy del ejecutor de migración.

1. Verificar propiedad, servicio, ambiente, revisión de origen y estado de recuperación. Conservar una copia nativa reciente y comprobada antes de aplicar.
2. Compilar la imagen nueva. Ejecutar primero la vista previa con las variables de **esa** instalación, sin publicar aún el nuevo PMS:

   ```sh
   npm run xenia:pms:model:upgrade
   ```

3. Aplicar desde el mismo artefacto, identificando explícitamente la propiedad:

   ```sh
   npm run xenia:pms:model:upgrade -- --apply --confirm-property UUID_DE_LA_PROPIEDAD
   ```

4. Verificar `core_model_upgrade_verified`, publicar la revisión probada en el ensayo y comprobar salud, SSO y circuitos. Registrar revisión, respaldo y resultado. Desactivar y retirar referencias del ejecutor temporal al terminar.

La vista previa usa una transacción de solo lectura. La aplicación comparte el bloqueo de instalación y toma el bloqueo de recuperación; si la instancia está congelada o restaurada, se rechaza. Las nuevas tablas reciben el mismo cerco de escritura de recuperación. Un tipo incompatible, una identidad incorrecta o un modelo desconocido revierte la transacción. Las ejecuciones concurrentes aplican una sola vez.

La reversión de una publicación conserva las tablas y columnas aditivas: no se borran los registros generados. Antes de volver a una revisión anterior se debe comprobar que puede interpretar las operaciones realizadas con la nueva versión; un respaldo no se restaura sobre la base activa como mecanismo automático de reversión.

## Aislamiento del paquete

El paquete Xenia no genera ni publica los archivos de código fuente de Maran. Sustituye los recursos de marca del servidor y el favicon por los de Xenia. Las rutas internas de descarga de documentos de Maran siguen fuera del runtime Xenia.

## Evidencia y pendientes

La validación utiliza clústeres PostgreSQL propios con sockets locales, cuentas y propiedades ficticias, el PMS compilado y SSO real contra una central también aislada. Se comprueban conservación de todos los campos anteriores, configuración y permisos; fallos atómicos; reintentos; recuperación de archivos y diarios; y rechazo de accesos de otra propiedad.

El CLI compilado también se ejecuta como proceso contra una instalación anterior: la vista previa conserva la base sin actualizarla, `--apply` sin confirmación se rechaza, y la aplicación con la propiedad explícita permite iniciar el modelo nuevo. El cálculo de digest está en un módulo puro para evitar que el empaquetado convierta una importación en el arranque del CLI de preparación.

El inventario general y la matriz funcional están en [xenia-maran-functional-parity.md](xenia-maran-functional-parity.md). Completar el arranque de los demás módulos y probarlos desde perfiles reales de cada área sigue siendo necesario para declarar paridad funcional publicada. También siguen separados el ensayo integral del asistente, el circuito comercial de comisiones y la activación personal de 2FA.
