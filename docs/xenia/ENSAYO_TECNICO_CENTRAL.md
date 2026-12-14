# Ensayo técnico de restauración de la central

El script `script/xenia-control-restore-drill.sh` prueba una **nueva captura lógica**
del esquema `xenia_control` en PostgreSQL 18. No restaura una instantánea nativa de
Railway ni activa una aplicación recuperada. No acredita recuperación de archivos,
claves/configuración, copias externas cifradas, hoteles independientes o un RTO.

Se ejecuta exclusivamente desde un PostgreSQL 18 temporal, nuevo, vacío y sin
aplicaciones conectadas ni acceso público. El servicio debe llamarse
`xenia-control-recovery-test-AAAAMMDD`, tener una réplica y recursos acotados. Nunca
se ejecuta desde el servicio original, no se cambia su volumen, no se congela su
autoridad y no se ejecutan `freeze-source` ni `activate`.

## Configuración privada y ejecución

Agregar **al destino temporal** las referencias del dominio privado, usuario,
base y contraseña del origen en `XENIA_RECOVERY_TEST_SOURCE_HOST`,
`XENIA_RECOVERY_TEST_SOURCE_USER`, `XENIA_RECOVERY_TEST_SOURCE_DATABASE` y
`XENIA_RECOVERY_TEST_SOURCE_PASSWORD`. No cambiar sus variables PG/POSTGRES.
Estos valores no se imprimen ni se pasan como argumentos de conexión. El proveedor
puede considerar personalizada una base al modificar sus variables; revisar el
aviso de soporte antes de hacerlo. Esta preparación no configura el proveedor.

Revisar el archivo y descargar **una revisión exacta**. Verificar su SHA-256 antes
de ejecutarlo, sin `curl | bash`. Mantener las credenciales en el entorno privado:

```sh
timeout -k 20s 240s bash /ruta-privada/xenia-control-restore-drill.sh \
  --target-service xenia-control-recovery-test-AAAAMMDD \
  --confirm ISOLATED_REVIEW_ONLY
```

Requiere Bash, herramientas PostgreSQL 18 y utilidades GNU indicadas al iniciar.
Usa hasta 128 MiB de volcado comprimido, 16 MiB por huella y una base interna nueva
con nombre aleatorio. No instala paquetes, crea dominios ni configura horarios.
Los archivos transitorios pueden contener datos en claro, se crean con permisos
privados en `/tmp` y se eliminan al terminar. No constituyen una copia para custodiar.
La marca de intento en `/tmp` bloquea una repetición en la misma réplica; no es una
cuota global ni persiste necesariamente después de recrear el contenedor.

El servicio/volumen y la carga del origen suman consumo del proveedor mientras se
usan. El timeout acota esta invocación, no la factura de la cuenta. Después del
ensayo retirar el servicio y volumen **temporales identificados**, incluyendo sus
referencias privadas; nunca retirar los originales.

## Qué comprueba

- Servicio correcto, PostgreSQL 18, destino vacío y servidores físicos distintos.
- Origen privado de sólo lectura, esquema reconocido y perfil de recuperación v1.
- Una instantánea MVCC compartida entre `pg_dump` y la comparación de datos. Un lock
  compartido sólo impide un traspaso de recuperación durante la captura; permite
  las escrituras normales de la aplicación original.
- Estructura de columnas, índices, restricciones y triggers, conteos y SHA-256 de
  cada fila persistente ordenados de forma estable, sin mostrar esas filas.
- Sesiones, grants, leases y estado antiguo de autoridad excluidos del volcado.
- Importación atómica en una base interna nueva. La recuperación queda retenida;
  deshabilita cuentas y conexiones importadas y verifica el bloqueo de escrituras.
- Eliminación de esa base interna y de los archivos privados tanto en éxito como
  en error. Sólo informa `central_logical_restore_verified` si la verificación y
  esas dos eliminaciones terminaron correctamente.

Un error devuelve un estado fijo y su fase. No reintentar sin revisar el resultado.
Si la limpieza falla, investigar y retirar el destino descartable; no publicar ni
conectar una aplicación a una base importada. El ensayo no elimina por sí mismo el
servicio PostgreSQL ni su volumen: eso corresponde al cierre de infraestructura.

## Prueba reproducible con datos ficticios

```sh
XENIA_PG_BIN=/usr/lib/postgresql/18/bin \
PATH=/usr/lib/postgresql/18/bin:$PATH \
node --import tsx script/xenia-control-restore-drill.test.mjs
```

La prueba crea dos clústeres PostgreSQL propios, sin TCP, con el esquema real y datos
ficticios. Sólo adapta el transporte del script a sus sockets locales. No lee una
DATABASE_URL operativa ni necesita secretos de producción. Prueba recuperación,
huellas, retención, conservación del origen, concurrencia, destino no vacío,
identidad compartida, perfil no reconocido, repetición y un archivo inválido.
