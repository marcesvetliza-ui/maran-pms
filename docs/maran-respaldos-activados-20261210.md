# Maran: respaldos automáticos y avisos activados

Activación autorizada por el titular y verificada el **10/12/2026 a las 13:43 de Argentina**. Se aplicó únicamente a Maran. Xenia conserva su configuración independiente.

| Control | Estado comprobado |
| --- | --- |
| Copias automáticas | Programador activo, a las **03:00 y 15:00 de Argentina**; ventana de arranque de una hora |
| Destino | Bucket privado existente `mp-prod-538cff63-backups`; componentes cifrados y manifiesto autenticado |
| Tamaño y capacidad | **64 MiB cifrados por copia automática**, capacidad observada **5 GiB** y advertencia **4 GiB** |
| Intentos | Tres iniciados por día, incluyendo manuales e interrumpidos; se conservaron los dos ya consumidos hoy |
| Reintentos y conservación | Sin reintentos automáticos, borrados ni cambios en los locks existentes |
| Control externo | Workflow activo en GitHub, a las **04:20 y 16:20 de Argentina**; sólo lectura de metadatos autenticados |
| Avisos | A `Contacto@xeniapms.com`, desde `respaldos@avisos.xeniapms.com`, ante fallos, ausencia de copia o advertencia de capacidad; hasta cuatro diarios, sin adjuntos |
| Envío antiguo de SQL adjunto | Desactivado; destinatario e historial conservados |
| Respaldo privado de RRHH | Conserva su programación y configuración |

La revisión activa de Maran es `9f91741934a1d93476492792d4b0ce45e2573f11`, despliegue Railway `22757025-9393-4163-9147-b090eba6220b`, con estado `SUCCESS`. El servicio respondió `status: ok`, `database: ok` y `financialReady: true`. El registro de arranque confirmó en ejecución los horarios, la zona `America/Argentina/Cordoba`, la ventana de 60 minutos y ambos límites de tamaño/capacidad. Las claves se conservaron como secretos; no se publican sus valores.

La primera copia automática queda **prevista para hoy, 10/12, a las 15:00 de Argentina**, y su primer control externo para las 16:20. Ambas ejecuciones estaban pendientes al verificar esta activación. No se forzó otra copia ni se envió otro correo de prueba. La llegada del correo de prueba anterior fue confirmada por el titular.

El [cambio del envío antiguo](https://github.com/marcesvetliza-ui/maran-pms/actions/runs/48595001584) verificó la versión publicada y la capacidad antes de modificar únicamente `enabled: false` en su configuración. Hizo una sola escritura, preservó el destinatario, confirmó el resultado y cerró la sesión administrativa. La prueba no solicitó capturas ni restauraciones. Su workflow temporal y la autorización de un solo uso fueron retirados en `1efe63b35fa970df72e1affb5e43dd4f7dc080d9`.

La [publicación revisada, PR 305](https://github.com/marcesvetliza-ui/maran-pms/pull/305), pasó los cinco workflows de validación sobre `46ca9f09f9d543fa11ddf3d507ba3d3532c56cad`: suite general, patrones de fechas, sintaxis de workflows, laboratorio de respaldos y controles del programador. Incluye 25 pruebas PG18/archivos/límites/avisos, los permisos de rutas y la compilación de la imagen con los respaldos cerrados por defecto. La corrección de salidas cortas pasó además 1.000 ensayos con archivos vacíos en Node 20. La activación posterior sólo cambió la condición del monitor; su sintaxis y el smoke de producción también pasaron. La suite general adicional que GitHub inicia con ese cambio de configuración seguía en curso al registrar el estado; el código del sistema coincide con la publicación ya validada.

El [monitor externo](https://github.com/marcesvetliza-ui/maran-pms/blob/9f91741934a1d93476492792d4b0ce45e2573f11/.github/workflows/maran-backup-monitor.yml) quedó registrado como activo, con cron UTC `20 7,19 * * *`, evento exclusivamente programado, rama `main` e intento 1. No se ejecutó manualmente. Su comprobación de metadatos no sustituye una restauración funcional del PMS ni garantiza detección continua ante demoras o caídas de GitHub.

Se mantienen los [costos y supuestos revisados](https://github.com/marcesvetliza-ui/maran-pms/blob/c8d3966def9f41de1e24d34bb60d207efbbd2e51/docs/maran-dos-copias-y-avisos-20261210.md), sin contratar otro servicio ni cambiar planes o topes. La cuenta conserva su alerta económica de R2; el programador aplica su freno técnico por capacidad. No se conserva ni publica información privada de facturación en este informe.

Para detener la programación: apagar `MARAN_OFFSITE_AUTOMATIC_ENABLED` en el servicio Maran y volver a deshabilitar la condición del monitor en su workflow. Se conservan las copias, claves y locks. El envío antiguo de adjuntos no se reactiva automáticamente.
