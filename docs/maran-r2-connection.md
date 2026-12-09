# Prueba aislada de conexión R2 de Maran

Esta rama permite probar el bucket privado `mp-prod-538cff63-backups` con las credenciales S3 guardadas en el entorno GitHub `maran-backups`:

- `MARAN_R2_ACCESS_KEY_ID`
- `MARAN_R2_SECRET_ACCESS_KEY`

La prueba no importa módulos del PMS, accede a PostgreSQL, lee SQL/archivos operativos ni configura una tarea recurrente. Usa un único objeto ficticio de menos de 1 KB en `connection-checks/<UUID>.bin`, cifrado con AES-256-GCM y una clave efímera exclusiva de datos inventados.

Hace como máximo cuatro solicitudes sin reintentos: PUT condicional, GET, DELETE de ese mismo objeto después de confirmar el PUT y GET para verificar su ausencia. No lista ni borra otros objetos. Redirecciones y cambios del bucket/endpoint están bloqueados. Cada solicitud tiene un límite de 15 segundos y la descarga de 1 KB. Una subida con resultado incierto puede dejar un objeto ficticio; el informe no lo presenta como eliminación confirmada.

El workflow se ejecuta únicamente al publicar cambios en sus tres archivos en `test/maran-r2-connection-20261209`. No requiere incorporar el workflow a `main`, que puede disparar despliegues de Maran. El entorno GitHub debe permitir esa rama específica para la prueba. Las acciones están fijadas por SHA; los secretos se exponen sólo al paso de conexión. El informe y resumen omiten claves, cabeceras, firmas, errores sin filtrar y datos personales.

Costo R2: un objeto temporal inferior a 1 KB, una operación de escritura y tres consultas/borrado de la prueba. Las franquicias se comparten por cuenta; fuera de ellas, el costo de operaciones es inferior a US$0,00001 según las tarifas Standard de la captura del 09/12/2026. El uso de GitHub Actions depende del plan del repositorio (repositorio observado público). No cambia producción ni genera envíos a personas.

Ejecutar los controles offline: `node --test script/maran-r2-connection.test.mjs`. Para publicar, revisar el destino, el SHA y la autorización del propietario. El propietario autorizó continuar con esta prueba después de cargar los dos secretos. Crear el entorno o guardar secretos no había ejecutado este workflow.

Un resultado aprobado demuestra acceso de subida/descarga, igualdad del contenido, autenticación del cifrado ficticio y eliminación verificada de ese objeto. **No demuestra una copia completa recuperable de Maran, privacidad de todas las vías públicas del bucket, aislamiento frente a otros buckets, retención protegida, cifrado con custodia recuperable ni límites automáticos de gasto**. Esos controles, la alerta de presupuesto y la restauración real se implementan por separado antes de activar copias operativas.
