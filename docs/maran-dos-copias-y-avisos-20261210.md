# Maran: dos copias diarias y avisos — propuesta para revisar

**Estado: preparado, probado y sin activar.** No se desplegó esta rama ni se modificaron variables productivas. En una ejecución independiente, el propietario autorizó un único correo de prueba: Resend lo aceptó y el titular confirmó su recepción el 10/12/2026. El flujo temporal fue retirado; ese permiso no activa la programación. El monitor programado sigue como plantilla fuera de `.github/workflows`. Xenia conserva su configuración independiente.

## Configuración propuesta

| Elemento | Propuesta |
| --- | --- |
| Origen | Servicio Maran existente, proyecto `538cff63-57db-4ec8-bee2-515a86bd9431`, ambiente `fda7f455-8e45-40ab-94d8-8b9a8104ce43`, servicio `767a7c93-80da-4dcd-ad1e-178919e6aa6e` |
| Horarios de copia | **03:00 y 15:00 de Argentina**, zona `America/Argentina/Cordoba` |
| Ventana de arranque | Hasta 03:59 o 15:59 si hay un reinicio; fuera de esa ventana no se recuperan automáticamente tareas omitidas |
| Protección frente a repetición | Una reserva persistente por fecha/hora, incluso si el intento se interrumpe; bloqueo PostgreSQL compartido con copias manuales |
| Cobertura | Misma base completa y volumen `/data/rrhh-backups` que la copia real restaurada; cifrado y verificación de descarga antes de publicar el manifiesto |
| Destino | Bucket privado existente `mp-prod-538cff63-backups`, clase Standard; sin recursos ni volúmenes nuevos de Railway |
| Control externo | GitHub Actions, runner estándar Linux, **04:20 y 16:20 de Argentina** (`20 7,19 * * *` UTC) |
| Qué comprueba | Manifiesto autenticado, ámbito Maran, ventana automática esperada, edad del punto consistente y espacio acumulado; no descarga componentes ni restaura datos |
| Destinatario propuesto | **Contacto@xeniapms.com**, con recepción del correo de prueba confirmada por el titular; los avisos automáticos siguen sujetos a la aprobación de activación |
| Remitente propuesto | `respaldos@avisos.xeniapms.com`; dominio, DKIM y SPF **Verified**. El envío real único pasó con HTTP 200 y recepción confirmada. La clave está guardada en GitHub `maran-backups`; su carga privada en el servicio Maran sigue pendiente |
| Correos | Sólo ante fallo, copia ausente/antigua o almacenamiento en advertencia. Sin adjuntos, datos de huéspedes, claves ni enlaces privados de descarga |

La base y los archivos conservan la limitación de la implementación verificada: no comparten una instantánea atómica. Dos copias por día apuntan a doce horas entre capturas en condiciones normales; hay que añadir la ventana de demora, la duración y posibles caídas. No es una garantía de pérdida máxima de doce horas ni archivado continuo/PITR.

## Límites que aplicará el código

| Control | Límite |
| --- | --- |
| Copia automática cifrada completa | **64 MiB**, incluidos los tres componentes; manifiesto adicional hasta 32 KiB |
| Componentes automáticos | Base hasta 48 MiB, archivo comprimido hasta 16 MiB, cápsula hasta 2 MiB, sujetos también al total de 64 MiB |
| Fuente automática | Base física hasta 256 MiB y archivos originales hasta 32 MiB; la base medida fue de unos 120 MB |
| Carga acumulada del bucket | **5 GiB observados**; se reserva margen antes de subir y se frena antes de exceder el límite |
| Advertencia del monitor | **4 GiB**; avisar para revisar capacidad antes del freno |
| Intentos | Máximo **tres iniciados por día de Argentina**, contando manuales e interrumpidos; como máximo dos ventanas automáticas |
| Reintentos | Ninguno después de reservar una ventana, aunque falle o quede interrumpida |
| Tiempo | Diez minutos por copia, más cierre de conexiones; no se aumenta el límite existente |
| Solicitudes R2 | Hasta 16 por copia automática; monitor hasta 20 páginas LIST y un manifiesto por control |
| Monitor | Dos controles diarios; hasta dos minutos de lectura y cinco minutos del job completo; rechaza reejecuciones de GitHub |
| Avisos | Hasta uno por ventana desde el origen y uno desde el monitor: **cuatro al día / 120 en 30 días**, sólo cuando requieren atención; sin reintentos de correo |
| Conservación | **Sin borrados ni expiración automáticos**. El lock existente de 14 días no se modifica |

Las copias manuales conservan los límites anteriores: hasta 4 GiB por copia y el mismo contador diario de tres. Ocupan el mismo espacio; pueden impedir una ventana automática si hay una copia en curso o se agotó el contador. Ese caso requiere revisión, sin reintentar silenciosamente. Los 64 MiB automáticos ofrecen aproximadamente cuatro veces el tamaño de la copia cifrada medida, no una garantía de que el crecimiento futuro siempre entre.

Si se alcanza un límite, se conserva lo ya guardado y se pide revisión. **5 GiB es un control de capacidad del agente, no un límite monetario de la cuenta Cloudflare.** La alerta de USD 5/mes sigue siendo sólo un aviso. No se amplían topes ni se cambian locks para resolver un fallo.

## Costos y supuestos

Medición utilizada: copia cifrada de 14.721.036 bytes, manifiesto de 2.032 bytes, bucket inicial de 14.723.176 bytes, una captura real de 7,385 segundos. Una sola captura no mide el consumo incremental de CPU/RAM ni la tendencia de crecimiento.

Con 60 copias en 30 días al tamaño medido:

- Crecimiento de objetos: **0,883 GB**; almacenamiento acumulado al final: **0,898 GB**. El promedio de picos diarios del primer mes sería aproximadamente **0,471 GB-mes**. No se supone que las copias se borren al cumplir treinta días.
- Tráfico de subida a R2 desde el origen: aproximadamente **0,883 GB/mes**. El tope automático de 64 MiB limita esa parte a unos **4,03 GB/mes** en treinta días, incluidos manifiestos. Las copias manuales y ensayos quedan aparte.
- Operaciones habituales: aproximadamente **360 de clase A y 300 de clase B por mes**, incluidas las dos comprobaciones externas diarias. Paginación o fallos pueden aumentar las operaciones dentro de los topes documentados.

| Concepto | Costo que puede sostenerse con la evidencia disponible |
| --- | --- |
| R2 Standard | **USD 0 adicionales si queda franquicia suficiente** de la cuenta: 10 GB-mes, 1 millón A y 10 millones B mensuales. Se comparte con el resto de la cuenta |
| R2 sin franquicia restante | Por el redondeo del proveedor, el escenario del primer mes puede sumar hasta **USD 4,875**; al tope de 5 GiB, hasta **USD 4,95** a la tarifa actual, o **USD 4,971** con la tarifa de transición. Son escenarios de R2, sin impuestos, no el costo total ni una promesa de facturación |
| Descarga desde R2 | Sin tarifa de egreso directo de R2; la verificación sí usa solicitudes |
| GitHub | Runner estándar Linux **sin cargo de cómputo mientras el repositorio observado siga público**. Sólo un JSON de metadatos por control, retención siete días; el uso compartido de artefactos de la cuenta no se auditó |
| Resend | **Free, USD 0/mes**, cupo de 3.000 correos mensuales y 100 diarios; se comprobó disponibilidad en la evidencia privada del titular. Hasta 120 avisos en 30 días caben con ese consumo. Pay-as-you-go apagado; el precio listado de USD 0,90/1.000 corresponde a una función de pago no activada |
| Railway | Tarifas de la cuenta confirmadas en captura: salida USD 0,05/GB; CPU USD 0,000463/vCPU/minuto; RAM USD 0,000231/GB/minuto, con redondeo de visualización. La subida medida a R2 suma aproximadamente **USD 0,044/30 días**, o **USD 0,201** si todas las copias automáticas llegan al tope. Falta medir CPU/RAM incremental; no se crea otro servicio |
| OpenAI | No participa en las copias ni en estos avisos |

La tarifa pública Standard del alta existente es USD 0,015/GB-mes hasta el 15/03/2027, luego USD 0,0185 salvo contrato; A USD 4,50/millón y B USD 0,36/millón. R2 redondea las unidades facturables; no corresponde presentar el prorrateo de unas pocas operaciones como importe final. La suma marginal depende de los contadores y franquicias del resto de la cuenta.

**Las tarifas de Railway, el plan/cupo de Resend y el dominio de envío ya están comprobados en las capturas del titular.** La factura exacta adicional sigue dependiendo de CPU/RAM incremental y del resto del uso de las cuentas. El abono y la proyección global de Railway corresponden al espacio de trabajo completo; no se deben sumar como costo de las copias. Esas cifras privadas de facturación se conservan fuera del repositorio público. El modelo ya incorpora las tarifas y el correo gratuitos observados; conserva el total exacto como pendiente en lugar de inventar uso de CPU/RAM:

`python3 script/maran-backup-costs.py --days 30`

La fórmula con los precios mostrados es: `subida_GB × 0,05 + vCPU_extra_min × 0,000463 + RAM_extra_GBmin × 0,000231 + otros incrementos facturables de tráfico DB/volumen`. Los correos entran sin cargo en el cupo Free observado, mientras el resto de la actividad deje lugar; alcanzar el cupo con pay-as-you-go apagado puede impedir envíos. El tiempo máximo de las 60 copias es diez horas de pared por mes; no equivale a diez horas de una CPU ni a un consumo adicional conocido. No se promete un tope global de USD 5. La evidencia privada de esta tarea conserva los datos de la cuenta sin información de pago ni credenciales en `ACCOUNT-OBSERVATIONS.json`.

## Preparado y validado

- Programador cerrado por defecto y ceñido al Maran identificado; reserva exclusiva en su volumen para impedir repeticiones tras reinicios o trabajadores simultáneos.
- Límites automáticos más bajos, conservando el flujo manual y su autenticación de administrador.
- Aviso de origen y lector externo separados; el lector rechaza URLs de base o tokens de Railway y sólo admite LIST/GET de metadatos del bucket fijo.
- Autenticación HMAC con la clave que ya está custodiada en `maran-backups`. No se crea otra clave de cifrado ni se solicita pegarla en el chat. El monitor posee capacidad criptográfica sensible porque usa esa clave existente; el código limita las lecturas a manifiestos, pero no equivale a un monitor con clave pública solamente. Un diseño con firma asimétrica requeriría una etapa adicional.
- Correo Resend con endpoint fijo, tiempo de espera de quince segundos, sin adjuntos ni respuestas arbitrarias del proveedor en los logs. La aceptación por Resend no acredita llegada a la bandeja por sí sola; para esta prueba, el titular ya confirmó la recepción. No se reenvía el mensaje de prueba.
- El comparador de archivos autentica primero un tar comprimido temporal privado (directorio 0700, archivo 0600), lo compara como archivo regular y lo elimina al terminar. El laboratorio detectó fallos intermitentes del flujo anterior por tubería con catálogos vacíos. Se incluyen casos vacíos, manipulación y limpieza; la reserva de disco existente se conserva. Ese temporal no se sube a R2 ni se adjunta a mensajes.
- Captura y restauración de datos ficticios en PostgreSQL 18 sin red, comprobación de ventanas, reinicios, duplicados, límites, corrupción, otra instalación y fallos del canal de avisos. Compilación de cliente/servidor y permisos de rutas.

El monitor externo revisa dos veces al día; GitHub puede demorar u omitir cron y desactiva tareas programadas de repositorios públicos tras periodos prolongados sin actividad. Antes de activar, configurar también las notificaciones de fallos de Actions y revisar periódicamente que el propio monitor siga ejecutándose. No se promete vigilancia continua ni detección inmediata si todo el origen o GitHub están caídos.

## Secuencia de activación para una aprobación posterior

1. Completado para la prueba: dominio **Verified**, credencial de envío preparada por el titular, secreto `MARAN_BACKUP_ALERT_RESEND_API_KEY` guardado en GitHub `maran-backups` y un único envío aceptado y recibido en `Contacto@xeniapms.com`. No se requiere otra clave ni repetir el correo de prueba.
2. Pendiente para una activación aprobada: guardar esa misma credencial privadamente en el servicio Maran y aplicar los dos nombres de correo. Los secretos R2 y de cifrado existentes no se regeneran. La confirmación del correo recibido no autoriza por sí sola las copias ni los avisos automáticos.
3. Publicar el código revisado con `MARAN_OFFSITE_AUTOMATIC_ENABLED=false`. Revisar identidad, espacio, clase Standard y recursos disponibles, y ratificar la estimación con las tarifas/cupos ya observados. Instalar el monitor desde la plantilla, inicialmente con la variable de repositorio `MARAN_BACKUP_MONITOR_ENABLED` apagada.
4. Registrar el ajuste anterior y **apagar el antiguo «Backup automático» que adjunta SQL por correo** en `/email-config`, clave `backup_auto_enabled`. Sus adjuntos exceden los 40 MB de Resend; no se lo presenta como copia R2 ni se deja duplicando capturas. El respaldo privado de RRHH conserva su programación.
5. Sólo tras esa revisión, habilitar `MARAN_OFFSITE_AUTOMATIC_ENABLED=true` en Maran y `MARAN_BACKUP_MONITOR_ENABLED=true` en las variables del repositorio. Verificar la primera ventana y su control externo; no forzar una captura extra ni un segundo intento automático si falla.
6. Revisar el consumo y crecimiento real durante el primer mes y aprobar por separado cualquier retención o limpieza. La preparación no incluye borrar copias al cumplir treinta días.

`config/maran-backup-schedule.proposed.env` contiene únicamente valores propuestos y banderas apagadas. `config/maran-backup-monitor.workflow.yml.disabled` no es un workflow instalado. El despliegue y la activación de copias, avisos automáticos y monitor externo siguen pendientes de aprobación.

Para revertir una activación futura: apagar el programador y el monitor, mantener copias y claves, y revisar intentos en curso. No borrar el bucket, retirar locks, restaurar una base ni reactivar automáticamente el envío antiguo de adjuntos que ya falla.

## Fuentes

- Capturas aportadas por el titular el 10/12/2026: Railway Billing/Usage del ciclo 24/11–24/12; Resend Billing/Usage y dominio `avisos.xeniapms.com`. Se transcribieron sólo planes, tarifas, cupos y estados; ninguna clave ni información de pago.
- [R2, precios y redondeos](https://developers.cloudflare.com/r2/pricing/), documentación oficial leída el 10/12/2026 mediante su repositorio; blob `9a0931a13de793b2f77d4d05ee4711f9260a695f`.
- [GitHub Actions, facturación](https://docs.github.com/en/billing/concepts/product-billing/github-actions), fuente oficial leída el 10/12/2026; blob `8eb24ae7a91e4f7aceff903aae7c069f40f19765`.
- [Restauración real de Maran](https://github.com/marcesvetliza-ui/maran-pms/actions/runs/48559425114): 281 tablas y 52 archivos verificados; no sustituye ensayos funcionales futuros del PMS.
- [Correo de prueba único](https://github.com/marcesvetliza-ui/maran-pms/actions/runs/48585011358): una solicitud aceptada con HTTP 200, sin reintentos. El titular confirmó después la recepción en esta conversación el 10/12/2026; la ejecución temporal ya fue retirada.
