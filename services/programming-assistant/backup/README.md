# Respaldo cifrado del asistente: preparación para revisión

Este ejecutor copia exclusivamente la base propia del asistente. Conserva conversaciones,
capturas guardadas como `data_url`, historial del SDK, presupuestos y reservas de consumo,
conciliaciones, claves de idempotencia y bandeja de avisos. No consulta tablas operativas del
PMS ni usa proveedores de IA o de correo. La plantilla está deshabilitada y no crea servicios.

## Archivo y recuperación

El formato `xenia-assistant` v1 combina un manifiesto autenticado y un volcado PostgreSQL
custom, comprimido con gzip nivel 6, dentro de AES-256-GCM. La clave tiene 32 bytes aleatorios
y usa un IV distinto en cada copia. El manifiesto incluye instalación, modo, revisión completa,
versiones PostgreSQL, inventario y SHA-256 del volcado. No incluye claves de Resend/OpenAI,
contraseñas de conexión ni un archivo `.env`. La clave de cifrado y la configuración privada
deben tener custodia separada del bucket; perder la clave impide recuperar las copias.

El perfil exige PostgreSQL 18, la identidad persistente `support_sdk_identity`, todas las tablas
del chat y del presupuesto y un inventario conocido. Rechaza tablas del PMS, esquemas ajenos,
otras instalaciones, clientes incompatibles o una base previamente retenida por recuperación.
Un cambio de esquema requiere revisar este perfil, sin omitir silenciosamente tablas nuevas.
El volcado usa una instantánea coherente de PostgreSQL, con conexiones de sólo lectura;
el asistente original sigue disponible y puede recibir mensajes durante la captura.

`database-only-v1` es una declaración explícita sobre este servicio: capturas y sesiones están
en PostgreSQL y la referencia al código se reconstruye desde la revisión de Git. No constituye
un respaldo de otros servicios, volúmenes, archivos mutables nuevos ni del PMS legado.

`restore-review` requiere una conexión destino explícita, PostgreSQL 18, una base vacía y
`XENIA_ASSISTANT_RECOVERY_CONFIRM=ISOLATED_REVIEW_ONLY`. Autentica el archivo y comprueba
el catálogo custom antes de escribir. Crea `public.support_recovery_hold` antes de importar,
usa una transacción para `pg_restore` y conserva la retención incluso si la importación falla.
El servicio incluye una comprobación de esa marca antes de inicializar motores, trabajadores,
notificaciones o tablas. Se necesita la revisión del servicio que incorpora esa comprobación;
un binario anterior no sabe reconocerla.

Los avisos pendientes/en envío/deshabilitados quedan en `held_recovery`; sus estados y leases
anteriores se conservan en `support_recovery_hold.outbox_before`. Los avisos enviados mantienen
su historial. Los saldos, reservas desconocidas, sesiones e idempotencia se conservan sin
reiniciar presupuestos, dar por conciliado consumo ni ejecutar trabajos importados.
Este paquete no incluye una orden para activar o liberar la base restaurada. Esa activación
requiere otra revisión, credenciales nuevas y conciliación de trabajos/avisos/consumo pendientes.

## Límites propuestos

| Concepto | Límite de esta versión |
| --- | --- |
| Horario candidato | 06:00 y 18:00 UTC; 03:00 y 15:00 en Argentina |
| Ventana | Una hora a partir de cada horario; fuera de ella no se conecta |
| Intentos | Uno por ventana y bucket de esta instalación; sin reintento del SDK ni del servicio Railway |
| Volcado comprimido | 16 MiB; el proceso se interrumpe si lo supera |
| Archivo cifrado | 16 MiB + hasta 64 KiB de manifiesto + 128 bytes de margen |
| Volcado | Hasta 60 segundos; conexión 5 s, espera de lock 1 s |
| Proceso programado | 120 segundos + 5 s de gracia para terminación, mediante `timeout` |
| Petición HTTP/S3 | Hasta 10 segundos por operación, dentro del plazo del trabajo |
| Destino | Bucket privado exclusivo de una instalación, modo y clave; máximo 1 GiB incluyendo metadatos |
| Inventario remoto | Hasta 10 páginas de 1.000 objetos; rechaza listados incompletos o tamaños inválidos |
| Conservación | Bloqueo de bucket propuesto de 14 días en R2; esta versión no borra objetos automáticamente |
| Al alcanzar el tope | Detiene nuevas escrituras de copias; conserva las existentes y devuelve un error |
| Recursos a fijar antes de activar | Una réplica, hasta 1 vCPU y 512 MiB de RAM; sin volumen persistente |

La falta de borrado automático implica que el almacenamiento crece: hay que revisar y archivar
historia antes de llegar al tope. No se promete una retención rotativa de 14 días. El tope del
ejecutor no es un límite de factura de Railway o Cloudflare ni controla otros servicios.
Una marca firmada liga todo el bucket a esta instalación/clave. Un bucket existente sin marca
debe estar vacío; no se adopta uno con archivos ajenos. Usar una credencial de lectura/escritura
restringida a ese bucket. El permiso de escritura de R2 puede incluir borrado: configurar y
verificar el bloqueo de 14 días en R2 antes de activar. Este código no ejecuta `DeleteObject`
ni configura o acredita ese bloqueo del proveedor. Con copias al tamaño máximo, revisar el
espacio antes de aproximadamente 31 días para evitar que el tope detenga nuevas copias.

Dos copias diarias dejan hasta unas 12 horas entre capturas cuando ambas se completan. Un
fallo puede ampliar ese intervalo. Esta frecuencia no acredita un RPO de una hora ni un RTO
operativo; el ensayo ficticio sólo valida el procedimiento de recuperación para revisión.

Cada ventana reclama primero un intento con escritura condicional. Una caída o fallo deja ese
intento consumido; una segunda invocación lo omite. La copia se declara `stored_verified` sólo
después de descargar sus bytes, verificar hash y AES-GCM, y publicar y leer un recibo firmado.
Una copia sin recibo tras un error queda preservada para revisión y no cuenta como verificada.
La descarga y la recuperación necesitan archivo/recibo, clave, identidad y revisión; no requieren
que sobreviva la base origen ni un registro SQL de copias.

Antes/después de la captura y después de la lectura remota se verifica `/health` del asistente
contra la revisión esperada, sin redirecciones. Se admiten HTTPS o HTTP en DNS privado
`*.railway.internal`; HTTP en loopback se permite sólo en pruebas. La asociación privada real
entre aplicación y base debe verificarse antes de aplicar la configuración.
El trabajo programado exige además una URL de base por DNS privado `*.railway.internal`.
Rechaza URLs públicas antes de conectar, para evitar transferencia pública de los datos sin
comprimir. En las pruebas se permiten exclusivamente loopback o socket Unix. La recuperación
manual en otro entorno usa una conexión destino explícita y no tiene esa restricción de origen.

## Configuración para revisar

Para revisar credenciales antes de configurar la base, `node backup.mjs check-secrets` exige
`XENIA_ASSISTANT_BACKUP_ENABLED=false` y comprueba exclusivamente el formato local de las
dos credenciales permanentes de R2 y de la clave AES. Identifica campos ausentes, recortados,
con puntos suspensivos o formato inválido mediante nombres/estados fijos. No muestra valores,
no abre conexiones y no crea copias. Un formato válido no acredita autenticación en R2,
custodia correcta, conexión a la base ni una recuperación. El resultado indica `format_only`.
La configuración separada `railway.xenia-assistant-backup-check.json` usa la imagen dedicada,
una réplica, cierre a los 15 s más 5 s de gracia, sin cron y sin reinicio automático. Es la
configuración de la comprobación inicial; el archivo de horario candidato se revisa por separado.

Usar `.env.example` como lista, con `XENIA_ASSISTANT_BACKUP_ENABLED=false`. No cargarla en el
servicio del asistente, en la central, en la demo ni en Maran. El ejecutor separado se construye
con este Dockerfile; `railway.xenia-assistant-backup.json` es una propuesta, no una activación.
La imagen arranca con `timeout -k 5s 120s node backup.mjs once`, no expone HTTP y sale como
`disabled` antes de abrir conexiones cuando falta la habilitación explícita.

Se requieren privadamente: la URL de la base propia, el `/health` asociado, la instalación,
la revisión del servicio que incorpora la retención, un bucket nuevo exclusivo, credencial
limitada a ese bucket y una clave AES nueva. No reutilizar la clave o la credencial de Maran.
La clave debe guardarse además en un gestor privado para recuperación. No pegarla en un chat.

Comandos preparados para un entorno privado de operación o recuperación:

```sh
# Ninguno cambia la habilitación guardada en Railway.
node backup.mjs once
node backup.mjs backup /ruta-privada/copia.xab
node backup.mjs verify /ruta-privada/copia.xab
node backup.mjs download OBJETO_DEL_RECIBO /ruta-privada/copia.xab
node backup.mjs restore-review /ruta-privada/copia.xab
```

`backup` exige habilitación explícita; `verify` y `restore-review` no la requieren.
`download` hace sólo lecturas y exige la configuración privada del destino, identidad y clave,
sin usar una URL origen. Las salidas contienen estados, códigos acotados y tamaños;
no se imprimen volcado, valores de filas, claves, URL de conexión ni errores crudos de libpq.

## Costos que deben revisarse antes de activar

El costo adicional depende de la cuenta y no se configura por código. Para un mes de 31 días,
62 trabajos, 1 vCPU/512 MiB como máximos y hasta 125 s por trabajo:

| Componente | Dimensionamiento |
| --- | --- |
| RAM Railway | Se presupuesta conservadoramente 1 GB durante 129,17 min a US$0,000231: aproximadamente US$0,030 |
| CPU Railway | Hasta 129,17 vCPU-min a US$0,000463: aproximadamente US$0,060 |
| Transferencia saliente Railway | Hasta aproximadamente 1,05 GB a US$0,05/GB: aproximadamente US$0,053 |
| Subtotal del ejecutor y su transferencia | Aproximadamente US$0,15; excluye arranque, compilaciones, carga adicional del servidor PostgreSQL y otros servicios |
| R2 Standard | Hasta 1 GiB del bucket; comparte la cuota gratuita de la cuenta |
| Operaciones R2 rutinarias | Hasta 1.428 clase A y 187 clase B; no incluyen ensayos/manuales/monitor adicionales |
| Modelos y correo | No hace llamadas a IA ni envía correos; no agrega consumo de Resend |

Las tarifas Railway anteriores deben confirmarse en la cuenta. El plan ya contratado, sus
US$20 de uso incluido y el consumo de los otros servicios se contabilizan por separado.
No se suma otra suscripción Pro por crear esta propuesta, ni se promete mantener la factura
total en US$20. Fijar los límites de CPU/RAM y comprobar el comportamiento de terminación del
servicio antes de habilitar el horario; el cómputo de arranque/compilación y el incremento de
CPU/RAM en el servicio PostgreSQL durante la lectura quedan por medir en el ensayo real.

La documentación oficial de R2 indica 10 GB-mes, 1 millón de operaciones A y 10 millones B
gratis para Standard, compartidos por cuenta. Fuera de esa cuota, los bloques se redondean:
un bloque adicional puede costar US$4,50 (A) y US$0,36 (B), aunque el ejecutor haga pocas
peticiones. El almacenamiento Standard para una suscripción existente anterior a enero de
2027 conserva US$0,015/GB-mes hasta el 15/03/2027; luego pasa a US$0,0185. Las suscripciones
nuevas desde el 01/01/2027 empiezan con US$0,0185. R2 no cobra la salida directa a Internet.

Con margen comprobado en la cuota gratuita, se espera un adicional pequeño de Railway
(el subtotal anterior es una referencia, no un precio cerrado). Sin margen, considerar unos
US$5 adicionales por bloques de operaciones/almacenamiento y Railway, más arranque y builds,
antes de aprobar el gasto. Confirmar cuota y tarifas reales: una alerta presupuestaria sólo
avisa y no corta la factura. No hay un límite monetario global implementado por este ejecutor.

Fuente de tarifas R2 consultada: [documentación oficial en su repositorio](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/docs/r2/pricing.mdx),
blob `9a0931a13de793b2f77d4d05ee4711f9260a695f`. Verificar cambios antes de activar.

Esta preparación no añade un monitor ni avisos de fallo de respaldo. Los avisos existentes de
soporte no equivalen a esos avisos. Antes de operar sin supervisión debe revisarse el monitor
y el canal de aviso, con su alcance, límites y costo propios; no se hicieron envíos de prueba.

## Validación reproducible

```sh
npm ci --prefix services/programming-assistant/backup
npm run check --prefix services/programming-assistant/backup
npm run build --prefix services/programming-assistant/backup
ASSISTANT_TEST_PG_BIN=/usr/lib/postgresql/18/bin npm test --prefix services/programming-assistant/backup
```

La prueba crea y elimina su propio clúster PostgreSQL 18, sólo por socket Unix, y un servicio
S3/health ficticio en loopback. No lee URLs de bases operativas y usa claves aleatorias,
contenido ficticio y credenciales S3 sintéticas. Comprueba recuperación de tablas/filas,
retención del servicio, outbox retenida, reservas de consumo, errores y claves incorrectas,
destino no vacío, límites, concurrencia, recibos y verificación remota. La prueba de arranque
de la imagen usa `--network none --read-only` y cero secretos. No demuestra aún un ensayo
con una copia real, acceso al bucket real, envío de avisos ni recuperación operativa aprobada.
