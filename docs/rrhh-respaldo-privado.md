# RRHH: respaldo privado, habilitación y recuperación

Esta entrega conserva las copias generales del PMS y su envío por correo sin cambios. Los legajos, novedades, documentación administrativa, vínculos, alcances e historial de RRHH se respaldan en un circuito independiente. El lector USB no se modifica.

## Configuración antes de habilitar datos reales

Configurar en el servicio, sin guardar secretos en GitHub:

- `HR_BACKUP_DIRECTORY`: ruta absoluta de un volumen privado persistente dedicado, por ejemplo `/data/rrhh-backups`. Debe quedar fuera del directorio público de la aplicación. Un directorio del contenedor que se pierde con un despliegue no sirve.
- `HR_BACKUP_KEY`: 32 bytes aleatorios codificados en Base64. Generar y custodiar mediante el gestor de secretos. Conservar una copia de recuperación separada del volumen y de los backups; perder esta clave impide descifrar las copias. Conservar las claves antiguas si se rotan.
- `HR_BACKUP_STORAGE_DURABLE=true`: declaración explícita del operador de que verificó el montaje persistente. La aplicación no puede demostrar por sí sola que un directorio local sobreviva a la eliminación de la infraestructura.

El operador debe verificar permisos, montaje, capacidad, respaldo externo del volumen y recuperación tras un reinicio. No se crean recursos de infraestructura ni se configuran secretos de producción automáticamente con esta rama. Revisar acceso y retención con el responsable del hotel. No hay borrado automático de copias; definir retención, monitorear capacidad y mantener una copia privada en otra ubicación. No enviar la clave junto a los archivos ni adjuntar estas copias al correo general del PMS.

Sin configuración válida o sin una copia reciente guardada y verificada, las API de RRHH quedan en modo consulta. Las escrituras devuelven un aviso de respaldo pendiente. Recepción, reservas, facturación, Caja, Housekeeping y Mantenimiento conservan sus circuitos y permisos. La configuración de permisos por rol permanece disponible fuera de RRHH.

## Funcionamiento

El proceso de respaldo de RRHH arranca en segundo plano después de las migraciones. Genera una copia al iniciar y luego aproximadamente cada 24 horas; revisa el estado cada 15 minutos y reintenta las fallas. Una copia de más de 36 horas o un intento fallido dejan las escrituras de RRHH en modo consulta hasta una nueva verificación correcta.

Se toma una instantánea consistente de las 21 tablas de `hr_private`, preservando precisión de fechas, relaciones e identificadores. También se guarda un manifiesto mínimo de las cuentas referenciadas por alcances y vínculos de usuario: ID y nombre de usuario. Los datos se comprimen y cifran con AES-256-GCM, con nonce aleatorio y autenticación del archivo. La clave no forma parte del archivo.

Antes de darlo por válido se restaura y compara el contenido de todas las tablas en un esquema temporal aislado, dentro de una transacción que siempre se revierte. Luego se escribe el archivo con permisos `0600`, se sincroniza, se comprueban sus bytes y se publica mediante renombrado atómico en el volumen. No se escriben documentos o SQL descifrados en disco. La carpeta se crea o ajusta a permisos `0700`. Se rechazan rutas públicas del PMS, incluso si se llega a ellas por un enlace simbólico.

En v5, los adjuntos usan objetos cifrados separados en `.rrhh-files/`; hay que conservar esa carpeta junto al manifiesto. Ver [Adjuntos de legajos](rrhh-adjuntos-xenia.md). El tamaño máximo del manifiesto es 32 MiB y el contenido descomprimido tiene un límite de 128 MiB. Si se supera, se informa una falla y no se habilitan escrituras. Una ampliación del esquema de RRHH requiere revisar y versionar también el formato de respaldo.

La pantalla de RRHH muestra el estado y la última verificación. `Respaldar y verificar ahora` requiere Consultar, Ejecutar respaldo privado, acceso global y acceso confidencial. Ni el estado ni las respuestas de error revelan la clave o la ruta de almacenamiento. No hay un endpoint público de descarga ni de restauración.

## Comprobación y recuperación operativa

Estos comandos son para un operador autorizado. Usar la misma versión del código y sus migraciones. No incluir la clave ni la URL de la base en argumentos de línea de comandos o archivos del repositorio; configurarlas mediante secretos del entorno.

Comprobar una copia:

```sh
node dist/hr-backup.mjs verify /ruta/privada/copia.hrbackup
```

En un checkout de desarrollo también puede ejecutarse con `npx tsx script/hr-backup.ts`. La comprobación descifra en memoria y restaura en un esquema aislado; no reemplaza datos vivos. Muestra únicamente resultado, fecha y cantidad de tablas y filas.

Para una recuperación por pérdida de datos:

1. Detener temporalmente las escrituras de RRHH y preservar el estado afectado para análisis. Elegir la copia y su clave.
2. Preparar una base de recuperación con las migraciones de la misma versión. Restaurar primero el respaldo del PMS y sus cuentas, verificando los vínculos de personal y el punto temporal de ambas copias.
3. Ejecutar la comprobación anterior. Revisar que las cuentas y registros operativos coincidan con el respaldo elegido.
4. Con las tablas de RRHH de RRHH vacías, ejecutar:

```sh
node dist/hr-backup.mjs restore /ruta/privada/copia.hrbackup --confirm-empty-hr
```

5. Validar legajos, novedades, documentación, alcances, vínculos y auditoría. Verificar y guardar una nueva copia antes de habilitar nuevamente el uso.

La recuperación rechaza un destino con cualquier registro de RRHH. Valida las cuentas asociadas a alcances y vínculos contra sus IDs y nombres de usuario; no crea ni altera cuentas del PMS. La carga de las tablas de RRHH y sus relaciones es transaccional y se compara con el respaldo antes de confirmar. Restaura la secuencia del historial. Un error conserva el destino sin una carga parcial. No hay una opción para sobrescribir legajos existentes desde la aplicación.

## Borradores de edición

Al editar un legajo se conserva una copia en memoria de los datos y la versión de inicio. Las consultas en segundo plano y los cambios de pestaña del mismo legajo no reemplazan ese borrador. Una actualización concurrente se avisa y bloquea Guardar hasta que la persona cancele la edición y revise la versión actual. El servidor mantiene su validación de versión y rechaza solicitudes desactualizadas.

Una falla temporal de lectura conserva el formulario y deshabilita Guardar hasta recuperar la consulta. Un rechazo de acceso o un legajo inexistente retira los datos de la pantalla. Los borradores no se guardan en almacenamiento persistente del navegador; cancelar, salir del legajo o cerrar la página los descarta.

La ampliación de dashboard y asistencia usa formato de datos versión 2 con trece tablas. Las copias anteriores versión 1 (siete tablas) siguen siendo verificables y recuperables en un destino RRHH completamente vacío. Ver [Dashboard y asistencia](rrhh-dashboard-asistencia.md).

La versión 5 incorpora adjuntos en dos tablas privadas y objetos de respaldo cifrados. Las versiones de datos 1–4 conservan compatibilidad. El comando de recuperación resuelve la carpeta `.rrhh-files/` junto al archivo seleccionado.
