# Adjuntos de legajos

Ruta: **RRHH → abrir colaborador → Documentación → Archivos del legajo**. La función probada en Xenia se promueve selectivamente a Maran; no modifica el asistente, los saldos de vacaciones, asistencia ni el informe para el estudio.

## Operación y permisos

Se puede cargar un PDF, JPG/JPEG o PNG de hasta 5 MiB directamente en el legajo o vincularlo a una presentación documental o novedad existente. El archivo es opcional: no exige crear requisitos ni novedades y no modifica fechas de presentación, vencimientos, aprobación o saldos. También se permite completar documentación histórica de personas de baja que el usuario puede consultar.

Se conservan los permisos actuales de RRHH: consultar para listar/descargar, editar para cargar/archivar, alcance por persona/sector y acceso confidencial para información reservada. La confidencialidad viene activada inicialmente. Un documento general requiere elegir esa opción explícitamente y queda disponible a quienes consultan ese legajo. Una vinculación reservada impone confidencialidad y el servidor vuelve a comprobarla en cada listado, descarga y archivo; no basta con conocer el UUID. Si un padre se vuelve confidencial, sus archivos quedan restringidos inmediatamente.

Las descargas autenticadas se sirven como archivos adjuntos, sin caché, con `nosniff` y política de contenido restrictiva; no existen URLs públicas ni previsualizadores de contenido activo. Se comprueban extensión, firma básica del formato y tamaño en el servidor; esto no equivale a un análisis antivirus. No se admiten documentos Office, ejecutables, SVG o HTML. El nombre nunca se utiliza como ruta del disco. Los contenidos y metadatos quedan en `hr_private`, fuera de los backups/correos generales, exportaciones de estudio y contexto del asistente.

Se auditan carga, descarga y archivo. Archivar requiere motivo, conserva bytes e historial y deja de ofrecer ese archivo para descargar; no hay borrado físico desde la interfaz. Los archivos médicos deben conservar su marca confidencial. Retención y eventuales eliminaciones definitivas requieren una política del responsable del hotel; no hay purga automática.

Cada carga tiene un identificador de envío. Ante respuesta perdida, el botón permite reintentar el mismo archivo/metadata sin duplicar su alta, aun con solicitudes concurrentes. Los archivos seleccionados viven sólo en memoria de la pantalla; no se guardan en almacenamiento del navegador ni se reenvían automáticamente. Al salir del legajo o recargar, hay que seleccionarlos de nuevo. La auditoría y los dos registros de metadatos/contenido se guardan o revierten juntos.

## Persistencia y respaldo versión 5

Los contenidos vivos se almacenan en PostgreSQL (`attachments` y `attachment_contents`), no en el disco temporal del servidor. Se reutilizan la configuración y custodia del respaldo privado existente: `HR_BACKUP_DIRECTORY`, `HR_BACKUP_KEY` y `HR_BACKUP_STORAGE_DURABLE`. No requiere una cuenta nueva de almacenamiento, enlaces de Drive ni habilitar acceso público. Se mantiene la protección ya existente de sólo consulta de RRHH hasta verificar el respaldo privado; los otros sectores no dependen de este circuito.

La copia v5 incluye las 21 tablas privadas. Para evitar que los documentos hagan exceder el límite del manifiesto, los contenidos se respaldan individualmente en objetos cifrados AES-256-GCM bajo **`.rrhh-files/`**, dentro del mismo volumen privado. Se deduplican por contenido y clave; el manifiesto cifrado `.hrbackup` contiene hashes/referencias verificadas en vez de los bytes. El respaldo toma una instantánea consistente de PostgreSQL, verifica cada objeto, restaura las tablas y comprueba contenido/hash/tamaño antes de darse por válido. Los objetos tienen permisos 0600 y sus carpetas 0700; no se escriben copias descifradas en disco. La memoria se acota a un archivo por vez.

**Desde v5, una copia recuperable es el archivo `.hrbackup` junto con la carpeta `.rrhh-files/` del mismo respaldo privado y la clave custodiada aparte.** Copiar o respaldar externamente el volumen completo, incluidos los archivos ocultos. No trasladar solamente el manifiesto. Conservar los objetos que puedan usar copias anteriores, incluidos archivos archivados; no se borran automáticamente. Mantener control de capacidad y la política de retención del volumen privado.

La herramienta `dist/hr-backup.mjs verify ARCHIVO` o `restore ARCHIVO --confirm-empty-hr` busca `.rrhh-files/` al lado del manifiesto. Rechaza objetos faltantes, alterados, referencias incompatibles y claves incorrectas. La restauración sigue exigiendo un esquema RRHH vacío y las cuentas del PMS restauradas primero; una falla no deja una carga parcial. Las copias v1–v4 siguen verificándose/restaurándose sin objetos externos. Si se rota la clave, el siguiente respaldo cifra sus objetos con la nueva desde PostgreSQL; conservar las claves antiguas para las copias antiguas.

## Validación operativa

En un ambiente de prueba aislado, usar un colaborador de prueba y un documento sintético: cargarlo como confidencial, descargarlo, vincular otro a una presentación existente y comprobar que ésta no cambia, y archivar con motivo. Probar un rol sin acceso confidencial y otro fuera del alcance. Verificar una copia privada y su recuperación antes de incorporar documentación real. Las pruebas automatizadas utilizan bases y archivos sintéticos aislados, nunca personas reales ni servicios externos.
