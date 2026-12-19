# Supervisión de asistentes, respaldos y consumo

La sección **Supervisión** de Xenia Control permite a la administración general consultar cada establecimiento y su última señal operativa. El estado administrativo del catálogo se muestra por separado: un alta activa sin señales no aparece como un asistente disponible. La vista muestra el asistente, dos coberturas de respaldo independientes (PMS y asistente) y el consumo diario de IA en USD, incluidos importes reservados y consumo pendiente de conciliación.

## Señales y evidencia

`GET /api/admin/supervision` requiere una sesión vigente de administración general. Los usuarios de hotel y administradores de un cliente no pueden consultar la flota. Devuelve hasta 50 establecimientos por página; `limit` admite 1–100 y `after` es el último UUID de la página anterior. Las respuestas son `no-store` y excluyen credenciales, URLs de bases, conversaciones, imágenes y detalles del archivo de respaldo.

`POST /api/pms/supervision` es un canal de servidor a servidor. Reutiliza la autenticación Basic de la ficha privada de esa instalación, sus cabeceras de modo/revisión y `X-Xenia-PMS-Instance`. No acepta identificadores de propiedad o de cliente elegidos por el cuerpo. Antes de guardar vuelve a comprobar, bajo bloqueo, que la credencial, base, instancia y revisión coincidan con la instalación activa y que el panel no esté en recuperación. El canal requiere una instalación vinculada mediante la confirmación existente `/api/pms/ready`.

El cuerpo estricto contiene `databaseId`, `runtimeId`, `revision`, `observedAt`, `assistant`, `backups` y `usage`. Los tres primeros son los datos de identidad ya confirmados del PMS. `observedAt` es una fecha ISO UTC, con antigüedad máxima de cinco minutos y tolerancia de reloj futuro de 30 segundos. La central asigna `receivedAt`; el emisor no puede renovarlo al repetir el mismo cuerpo. Observaciones anteriores o distintas con la misma fecha reciben 409.

```json
{
  "databaseId": "11111111-1111-4111-8111-111111111111",
  "runtimeId": "22222222-2222-4222-8222-222222222222",
  "revision": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "observedAt": "2026-12-13T18:00:00.000Z",
  "assistant": { "state": "ready", "revision": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" },
  "backups": { "pms": null, "assistant": null },
  "usage": { "day": "2026-12-13", "spentUSD": 0.12, "reservedUSD": 0.02, "limitUSD": 1, "uncertain": false }
}
```

Todos los valores del ejemplo son ficticios. `assistant` admite null o los estados `ready`, `disabled`, `error`, `unknown`; `ready` exige una revisión. Cada respaldo admite null o un objeto con `state` (`unverified`, `running`, `failed`, `verified`), `lastAttemptAt`, `lastVerifiedAt`, `verificationId`, `archiveDigest` y `archiveBytes`. Los cuatro últimos deben estar todos presentes o todos en null; un estado verificado requiere la evidencia completa y un estado sin verificar no puede incluirla. Los importes son números finitos no negativos; el presupuesto es positivo. Un gasto superior al límite se acepta como evidencia y se muestra como agotado. `usage:null` significa desconocido; no equivale a cero.

`verificationId` es la referencia del registro que informa la verificación: el `run_id` del diario del PMS o el `pointId` del recibo firmado del asistente. No se usa para activar una recuperación. El contrato se comparte en `shared/xeniaSupervision.ts`; el nombre anterior del borrador, `pointId`, no se acepta como sustituto de esta referencia.

El productor debe obtener estos campos del resultado real de salud, del registro de verificación remota de cada respaldo y del registro de consumo de su propia instalación. Debe enviar null para una cobertura que no pueda comprobar. La central valida el emisor y la forma de la evidencia: **no descarga ni descifra R2**, por lo que la interfaz dice «Copia verificada informada». No equivale a un ensayo de restauración. Este cambio no instala un productor periódico: hasta conectarlo, la interfaz muestra «Sin señal» y «Sin información».

## Emisor manual preparado

`publishPmsSupervision` obtiene la identidad de la base del PMS, comprueba su vinculación y mantiene el bloqueo compartido de recuperación hasta recibir la confirmación de Control. La lectura usa una transacción de sólo lectura. Una congelación que termine antes de adquirir el bloqueo se observa antes de consultar al asistente. La central comprueba de nuevo la credencial, base, instancia y revisión al recibir el informe.

El diario local de respaldos se consulta únicamente para el runtime actual. Un último intento fallido o incompleto no se transforma en correcto por existir un intento anterior verificado. La falta del diario o una evidencia incompleta dejan la cobertura desconocida. Un diario vacío preparado permite informar «Sin verificar».

`assistantSupervisionSource` usa sólo `GET /health` y `GET /usage` del origen privado exacto configurado. El segundo reutiliza el secreto y el identificador de instalación que comprueba el runtime del asistente, sin permisos de revisor. Exige la revisión prevista, motor oficial y estado de configuración; no consulta conversaciones, no invoca modelos ni devuelve cuerpos de error. Los importes se extraen del registro agregado que expone el asistente, incluido el reservado y el límite más restrictivo. El día debe coincidir con Argentina. El consumo sin conciliar o calculado con precios conservadores conserva la marca de incertidumbre. Las respuestas tienen un máximo de 16 KiB, no siguen redirecciones y tienen un plazo de cuatro segundos.

El adaptador `assistantBackupSupervisionSource` acepta los comprobantes del trabajador de respaldos existente: propietario, último intento y recibo correspondiente. Valida sus firmas HMAC, instalación, modo, revisión, archivo y fechas, y transmite únicamente la referencia, huella, tamaño y fechas de verificación. Un intento sin recibo queda en curso y pasa a fallido a los 30 minutos. El adaptador no busca una copia antigua para reemplazar el último intento.

La biblioteca `dist/xenia-backup/assistant-evidence.js` incluye `assistantBackupStorageSource` para el trabajador que ya custodia la clave. Reutiliza su cliente S3 con un único intento por solicitud, su bucket, identidad y clave existentes; no lee variables ni inicia consultas al importarse o construir la fuente. Su método `read` devuelve sólo la observación permitida por el canal de supervisión. **El CLI del PMS no obtiene claves de R2 ni de cifrado y deja el respaldo del asistente en null.** Esta preparación no convierte la comprobación de conexión ya realizada en una copia real.

El lector comprueba primero el propietario firmado. Lista únicamente el prefijo de intentos de esa instalación, selecciona la ventana canónica más reciente y valida la firma del intento antes de construir la lectura de su recibo. Repite el listado y las lecturas del intento y propietario antes de devolver el resultado; si detecta un cambio, descarta la observación. No usa `LastModified`, no retrocede hacia un recibo viejo cuando falta el del último intento y distingue un recibo ausente (404) de un error de acceso.

Las consultas usan sólo List y Get, sin descargar archivos cifrados ni crear, borrar o modificar objetos. Cada objeto de metadatos admite hasta 8 KiB; cada listado admite diez páginas de hasta mil entradas. Con el cliente sin reintentos, una observación requiere como máximo 25 solicitudes y tiene un plazo total de ocho segundos. Un propietario desconocido, firmas incorrectas, claves ajenas al prefijo, fechas futuras, paginación repetida o evidencia incompleta no producen un estado verificado.

La biblioteca está preparada y probada con el SDK real contra un servidor S3 local con datos ficticios. Queda pendiente invocarla dentro del trabajador real y conectar su observación con el transporte privado de supervisión, después de validar la copia y la recuperación. No se cambian los comandos de copia, las credenciales ni los despliegues existentes.

Las fuentes opcionales que fallen, entreguen datos de otra instalación/revisión o una observación de más de un minuto quedan desconocidas. Un límite global de 12 segundos cancela también una fuente que ignore su señal de cancelación. No hay reintentos ni temporizadores periódicos.

La compilación del PMS incluye `dist/xenia-pms/supervision.js`, pero ningún arranque lo ejecuta. `XENIA_SUPERVISION_ENABLED` ausente o `false` termina antes de leer configuración, abrir una base o acceder a la red. Con `true`, el comando predeterminado `check` sólo valida configuración y no comprueba acceso ni salud:

```sh
node dist/xenia-pms/supervision.js check
```

El envío posterior requiere invocar expresamente `send-once`, con la ficha privada del PMS custom y una compilación de su misma revisión confirmada. La fuente opcional del asistente requiere el grupo completo `XENIA_SUPERVISION_ASSISTANT_ORIGIN`, `SUPPORT_INSTALLATION_ID`, `SUPPORT_APP_VERSION` y `SUPPORT_SHARED_SECRET`. El origen del asistente debe ser DNS privado de Railway; únicamente las pruebas explícitas admiten loopback. No se incluyen valores de credenciales en los ejemplos ni en las respuestas del emisor.

Esta entrega sólo prepara y prueba el emisor. La configuración de servicios reales, el despliegue y una eventual frecuencia periódica se revisan por separado.

Las señales vencen a los 15 minutos, los respaldos informados a las 18 horas y el consumo al cambiar el día de Argentina. La pantalla actualiza las edades localmente sin hacer sondeos periódicos. El botón Actualizar señales consulta únicamente la base central. La rotación de la ficha, el cambio de instancia/revisión o la deshabilitación invalidan los datos anteriores. Una respuesta tardía no puede recuperar información de una cuenta que ya cerró sesión.

## Preparación y publicación posterior

La migración 5 agrega una única fila de última señal por instalación; se ejecuta mediante el comando explícito de preparación de Xenia Control. El arranque comprueba la migración y no cambia el esquema. La tabla queda cubierta por el cercado de recuperación central y por el respaldo de su esquema. La restauración existente deshabilita las instalaciones, rota las credenciales y borra su revisión/instancia activa: los informes importados no recuperan un estado vigente.

Esta entrega se prepara en una rama independiente para revisión. No cambia la rama del asistente o la del respaldo, no agrega cron ni ejecuta el emisor contra servicios reales. Las pruebas usan únicamente servicios y bases descartables con datos ficticios. Su publicación y la conexión de productores se revisarán después del cierre de la protección y continuidad. La verificación real de copia y restauración sigue siendo una tarea separada.

## Verificación reproducible

Con PostgreSQL local y las dependencias del proyecto:

```sh
npm run xenia:check
npm run xenia:supervision:test
npm run xenia:pms:supervision:test
npm run xenia:assistant-evidence:test
npm run xenia:supervision:browser
npm run xenia:build
```

Las pruebas crean un clúster nuevo con sockets Unix y datos ficticios; no aceptan una URL de base operativa. `XENIA_PG_BIN` y `XENIA_BROWSER_PATH` pueden seleccionar binarios locales. Las capturas del navegador se guardan solo si se indica `XENIA_SCREENSHOT_DIR`. La verificación multihotel de GitHub incluye estas pruebas junto con las pruebas existentes de permisos, sesiones y recuperación.
