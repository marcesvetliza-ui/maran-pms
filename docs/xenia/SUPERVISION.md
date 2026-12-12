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

Todos los valores del ejemplo son ficticios. `assistant` admite null o los estados `ready`, `disabled`, `error`, `unknown`; `ready` exige una revisión. Cada respaldo admite null o un objeto con `state` (`unverified`, `running`, `failed`, `verified`), `lastAttemptAt`, `lastVerifiedAt`, `pointId`, `archiveDigest` y `archiveBytes`. Los cuatro últimos deben estar todos presentes o todos en null; un estado verificado requiere la evidencia completa y un estado sin verificar no puede incluirla. Los importes son números finitos no negativos; el presupuesto es positivo. Un gasto superior al límite se acepta como evidencia y se muestra como agotado. `usage:null` significa desconocido; no equivale a cero.

El productor debe obtener estos campos del resultado real de salud, del registro de verificación remota de cada respaldo y del registro de consumo de su propia instalación. Debe enviar null para una cobertura que no pueda comprobar. La central valida el emisor y la forma de la evidencia: **no descarga ni descifra R2**, por lo que la interfaz dice «Copia verificada informada». No equivale a un ensayo de restauración. Este cambio no instala un productor periódico: hasta conectarlo, la interfaz muestra «Sin señal» y «Sin información».

Las señales vencen a los 15 minutos, los respaldos informados a las 18 horas y el consumo al cambiar el día de Argentina. La pantalla actualiza las edades localmente sin hacer sondeos periódicos. El botón Actualizar señales consulta únicamente la base central. La rotación de la ficha, el cambio de instancia/revisión o la deshabilitación invalidan los datos anteriores. Una respuesta tardía no puede recuperar información de una cuenta que ya cerró sesión.

## Preparación y publicación posterior

La migración 5 agrega una única fila de última señal por instalación; se ejecuta mediante el comando explícito de preparación de Xenia Control. El arranque comprueba la migración y no cambia el esquema. La tabla queda cubierta por el cercado de recuperación central y por el respaldo de su esquema. La restauración existente deshabilita las instalaciones, rota las credenciales y borra su revisión/instancia activa: los informes importados no recuperan un estado vigente.

Esta entrega se prepara en una rama independiente para revisión. No cambia la rama del asistente o la del respaldo, no agrega cron ni llama modelos, correo, almacenamiento externo o bases de establecimientos. Su publicación y la conexión de productores se revisarán después del cierre de la protección y continuidad. La verificación real de copia y restauración sigue siendo una tarea separada.

## Verificación reproducible

Con PostgreSQL local y las dependencias del proyecto:

```sh
npm run xenia:check
npm run xenia:supervision:test
npm run xenia:supervision:browser
npm run xenia:build
```

Las pruebas crean un clúster nuevo con sockets Unix y datos ficticios; no aceptan una URL de base operativa. `XENIA_PG_BIN` y `XENIA_BROWSER_PATH` pueden seleccionar binarios locales. Las capturas del navegador se guardan solo si se indica `XENIA_SCREENSHOT_DIR`. La verificación multihotel de GitHub incluye estas pruebas junto con las pruebas existentes de permisos, sesiones y recuperación.
