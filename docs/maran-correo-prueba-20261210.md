# Maran: un correo de prueba preparado, todavía sin enviar

La clave de envío fue creada y guardada por el titular en el entorno GitHub `maran-backups`, según sus confirmaciones. No se leyó ni exportó su valor. El dominio `avisos.xeniapms.com` figura Verified, con DKIM/SPF verificados y envío habilitado en las capturas del 10/12/2026. Todavía falta comprobar el envío y la recepción reales.

## Mensaje exacto para revisar

- De: **respaldos@avisos.xeniapms.com**
- Para: **Contacto@xeniapms.com**
- Asunto: **[Maran] Prueba de avisos de respaldos**

```text
Este es un correo de prueba para verificar el envío de avisos de respaldos de Maran.

La prueba no informa ningún incidente ni activa la programación de copias o el monitor externo.
No incluye adjuntos, datos del hotel ni claves.

Si recibiste este mensaje, confirmá su recepción en la conversación donde estamos configurando los respaldos.
```

## Alcance del único intento

Un único POST a `https://api.resend.com/emails`, con tiempo de espera de quince segundos y sin reintentos. El destinatario, remitente y texto están fijados en el script. Un resultado de red ambiguo no autoriza repetir el envío. Resend recibe una clave de idempotencia estable para esa ejecución.

La ejecución propuesta usa un runner estándar Linux de GitHub y únicamente `MARAN_BACKUP_ALERT_RESEND_API_KEY` del entorno `maran-backups`. No carga claves R2 ni de cifrado, URLs de bases o tokens de Railway; rechaza esos valores si aparecen. No accede al PMS, no crea otra copia, no reinicia servicios y no activa el programador ni el monitor. El job completo tiene un máximo de tres minutos.

Se conserva por siete días sólo un JSON de resultado con cantidades, estado HTTP y aceptación del proveedor; no se guardan la clave ni respuestas arbitrarias del proveedor. Una aceptación por Resend no prueba recepción en la casilla: el titular debe confirmar que llegó y revisar correo no deseado si hace falta.

Con el plan Free y los cupos disponibles mostrados por el titular, consume **un correo del cupo**, sin cargo adicional previsto. El cómputo del runner estándar es gratuito mientras este repositorio permanezca público. No participa OpenAI ni se generan cargos de Railway/R2 por esta prueba; no se contrata otro plan.

## Preparación y activación separadas

Las pruebas automatizadas utilizan exclusivamente una función HTTP simulada y claves inventadas. El workflow real se conserva fuera de `.github/workflows`, en `config/maran-single-notice-test.workflow.yml.disabled`. La marca `script/maran-single-notice-test-authorized-20261210.txt` no existe en la preparación.

Después de la autorización explícita del mensaje, se trasladarán únicamente el script, su test y el workflow de un solo uso a la rama ya permitida `test/maran-offsite-live-check-20261209`. Agregar la marca nueva habilitará ese único intento; `run_attempt > 1` está rechazado. Después del resultado se retirarán el workflow real y la marca para evitar otro disparo.

Esta prueba verifica la combinación de credencial, dominio y casilla de destino. La instalación del código de avisos en Maran y la activación de las dos copias diarias permanecen como pasos posteriores sujetos a la revisión ya preparada.
