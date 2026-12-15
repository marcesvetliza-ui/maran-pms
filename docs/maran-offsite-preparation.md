# Copia externa Maran — implementación candidata, manual y deshabilitada

## Problema y resultado

El SQL anterior exporta datos de `public`, sin los otros esquemas ni el volumen de RRHH. El correo automático observado falla por superar 40 MB de contenido/adjunto en Resend; el propietario informó una descarga SQL de 68,7 MB, aún sin restauración acreditada.

Esta propuesta agrega una captura cifrada desde el servicio Maran que ya dispone de la base y del volumen `/data/rrhh-backups`. No requiere pasar una URL PostgreSQL a GitHub. La nueva función permanece cerrada sin `MARAN_OFFSITE_BACKUP_ENABLED=true`, no registra cron, no modifica operaciones del hotel y no expone restauración ni descarga de datos por HTTP. Los envíos antiguos por correo conservan su configuración actual; esta preparación no los da por reparados.

**No desplegar ni cargar valores productivos antes de la revisión del propietario.** El alcance original pide: «La creación de recursos facturables, nuevas credenciales, cambios de producción y activación de tareas remotas debe presentarse al final como una implementación concreta y revisable, con costos y alcance».

## Destino y origen cerrados

Sólo proyecto Railway `538cff63-57db-4ec8-bee2-515a86bd9431`, ambiente `fda7f455-8e45-40ab-94d8-8b9a8104ce43` y servicio `767a7c93-80da-4dcd-ad1e-178919e6aa6e`. No es un perfil Xenia ni un respaldo de otro establecimiento.

Destino fijo: bucket privado informado `mp-prod-538cff63-backups`, endpoint de su cuenta R2, componentes bajo `backups/<fecha UTC>/<UUID>/`. No se admite endpoint, bucket, ruta de origen, comando ni URL de base desde una petición. Se rechazan instalaciones distintas y se exige el volumen declarado durable. La asociación real de `DATABASE_URL` con PostgreSQL Maran y el montaje real deben reconfirmarse antes de activar: los nombres de variables no certifican esa asociación.

PostgreSQL: cliente 18.7 privado en `/opt/postgresql18`; el control comprueba versión mayor 18 del servidor y de ambos binarios. No se sobrescribe libpq del sistema: `LD_LIBRARY_PATH` se establece sólo en los subprocesos. Las dos etapas Node fijan Debian bookworm para mantener compatibilidad. La imagen de producción se compila en CI, sin publicación, arranque del PMS ni secretos.

## Componentes y comprobaciones

1. Dump PostgreSQL custom comprimido de todos los esquemas de usuario: estructura, datos, secuencias y permisos declarados en el dump. Snapshot exportado desde una transacción de lectura repetible y de sólo lectura; no se filtra a `public`. Un fallo de lectura/privilegios cancela la copia. No incluye roles globales, configuración del servidor ni contraseñas de infraestructura.
2. Archivo tar.gz del volumen declarado completo, con directorios vacíos y objetos históricos. Rechaza symlinks, hardlinks de archivos, tipos especiales, tamaños excesivos y cambios detectados. Excluye sólo `.maran-offsite-state/` y los patrones temporales atómicos de RRHH documentados en el código. Los nombres/checksums de cada archivo quedan dentro de la cápsula cifrada, no en logs ni en el manifiesto público. Se compara el tar con los archivos presentes y se contrasta el inventario antes/después. No se leen otras rutas del contenedor.
3. Cápsula cifrada: inventario privado, cantidades por tabla en el snapshot, pruebas de integridad y las claves de datos existentes HR/TOTP/Channex y las efectivas de pagos en línea y Google necesarias para descifrar datos históricos. El alcance es una lista explícita de esas claves: no se serializa el entorno, claves R2, URL PostgreSQL, claves OpenAI o contraseñas de proveedores. La raíz de cifrado independiente nunca va dentro de la cápsula.
4. Manifiesto autenticado por HMAC, publicado **después** de subir/descargar/autenticar los tres componentes. Cada componente usa AES-256-GCM con sal, nonce aleatorios y derivación HKDF separada; la cabecera enlaza instalación, ejecución, tipo y versión de clave. Se verifican tamaño, SHA-256, etiqueta de autenticación y contenido descifrado. La carga usa nombres irrepetibles y `If-None-Match: *`.

El estado `stored_verified` significa almacenado, leído y autenticado. **No significa restaurado.** El manifiesto conserva `restorationVerified=false`. Si se publica el manifiesto pero no se puede actualizar el diario, se distingue `stored_state_unconfirmed`. Si una operación queda incierta no se reintenta ni se borran objetos protegidos; corresponde revisar ese intento y su UUID. El control diario es persistente, cuenta ejecuciones iniciadas y sobrevive reinicios.

La base tiene su `databaseConsistentAt` exacto. Los archivos tienen un intervalo de captura y comprobación, no un snapshot atómico compartido con PostgreSQL. `consistentAt` usa como cota conservadora el inicio del inventario; no se calcula pérdida potencial desde el fin de la carga. Los adjuntos vigentes de RRHH también están en la base; los objetos históricos externos se conservan con el volumen. Se debe comprobar esa relación en la restauración real antes de declarar RPO/RTO.

## Topes de esta etapa

| Control | Tope fijo |
|---|---:|
| Dump cifrado | 2 GiB |
| Volumen: bytes de archivos y tar cifrado | 2 GiB cada control |
| Cápsula cifrada | 32 MiB |
| Suma cifrada por copia | 4 GiB |
| Ocupación observada de todo el bucket, incluidos intentos parciales | 5 GiB |
| Intentos diarios iniciados, hora Argentina | 3 |
| Tiempo de captura/carga | 10 minutos; una consulta puede tardar hasta su timeout de 20 s en cerrar |
| Solicitudes R2 | 48, sin reintentos ni redirects |
| Inventario | 50.000 entradas, 32 niveles |
| Reserva de disco temporal | 512 MiB además de la estimación de captura/verificación |

Se verifica capacidad antes de exportar y contra los tamaños cifrados antes de subir. El listado incluye objetos fuera de `backups/` y se limita a 20 páginas; si no puede completarse, se detiene. La exclusión mutua combina proceso y advisory lock en la base. Otros escritores o cambios administrativos externos pueden alterar la ocupación: estos límites corresponden al productor Maran, no son un corte de facturación global del proveedor.

No hay borrado, retención automática, S3 multipart ni expansión automática de límites. Los parciales consumen cuota y pueden quedar bloqueados por la regla `backups/` durante 14 días. El bloqueo actual se acreditó con un marcador ficticio; su duración completa/configuración exacta y la privacidad siguen requiriendo contraste del panel. No quitar locks para liberar capacidad.

## Consumo y cambio productivo a revisar

Este cambio desplegado modifica la imagen de **un servicio Maran** y requiere un despliegue/reinicio normal; no migra datos ni cambia PostgreSQL o Xenia. El control cerrado por defecto no abre conexiones ni exporta datos. Una comprobación manual habilitada consulta metadatos, inventario local y listado R2, sin subir una copia. Una captura real consume CPU/lectura de disco, espacio temporal y transferencia en Railway; no se acreditó todavía la tarifa total efectiva de ese servicio.

Referencia R2 obtenida en la auditoría: Standard USD 0,015/GB-mes, con 10 GB-mes gratuitos compartidos por cuenta; operaciones A USD 4,50/millón y B USD 0,36/millón después de franquicias. Hasta 5 GiB retenidos equivalen aproximadamente a 5,37 GB: unos USD 0,081/mes de almacenamiento si no hubiera franquicia disponible, más operaciones. La cuota es compartida con otros usos y puede cambiar la tarifa en 2027 según la condición mostrada por Cloudflare. Una copia usa normalmente 5 operaciones A (listado y cuatro PUT) y 4 B (cuatro GET); pueden aumentar las páginas del listado. La salida directa de R2 no elimina cargos de Railway.

La alerta de **USD 5/mes** fue confirmada por el propietario; sólo avisa. Esta fase no crea un servicio nuevo de pago ni autoriza automáticamente ampliar almacenamiento/cadencia. La primera comprobación real debe mostrar tamaños y espacio antes de aprobar la primera carga y medir costos. No se promete un costo total cero.

## Activación después de revisar, no ejecutada por esta propuesta

1. Revisar el diff/CI y confirmar despliegue para Maran. Revalidar montaje y asociación de base desde Railway con los accesos ya autorizados. Elegir una ventana operativa adecuada; conservar la revisión anterior para revertir la imagen.
2. Sólo después, cargar de forma privada en **Variables del servicio Maran**, no en PostgreSQL ni Xenia: `MARAN_R2_ACCESS_KEY_ID`, `MARAN_R2_SECRET_ACCESS_KEY`, `MARAN_BACKUP_ENCRYPTION_KEY`, versión `MARAN_BACKUP_KEY_VERSION=maran-20261209-v1`. Conservar la misma raíz guardada en el gestor privado y las versiones históricas. Guardar variables en Railway puede reiniciar el servicio; agruparlo con el despliegue aprobado. No pegar valores en chat, commits o logs. GitHub no los traslada a Railway.
   Antes de usar esa raíz para datos operativos, restringir el entorno GitHub `maran-backups` a las ramas y revisores acordados: en la inspección inicial no tenía restricciones de despliegue. Los workflows de esta propuesta no solicitan ese entorno ni sus secretos. La custodia fuera de proveedores fue informada por el propietario y debe comprobarse en el ensayo de recuperación.
3. Habilitar únicamente el comando manual con `MARAN_OFFSITE_BACKUP_ENABLED=true` una vez aprobado. No hay interruptor de automático en esta versión. Los controles estrictos requieren la revisión SHA disponible en `RAILWAY_GIT_COMMIT_SHA` y el volumen RRHH ya configurado.
4. Con administrador en `https://maranpms.com.ar/email-config`, pestaña **Backup**, abrir **Copia externa cifrada de Maran → Comprobar acceso y capacidad**. No hace una carga ni prueba de restore. Revisar el resultado y el consumo previsto; el endpoint de comprobación está limitado al origen exacto de Maran, rol admin y permiso existente de backup.
5. Tras revisar y aprobar la carga real, marcar la confirmación visible y pulsar **Crear una copia cifrada** una sola vez. Consultar estado, nunca volver a iniciar por una respuesta incierta. Alternativa de operador: `node dist/maran-offsite.mjs check`, y captura autorizada `node dist/maran-offsite.mjs capture --create-maran-copy`. Nunca hay restauración productiva desde estos comandos.
6. Descargar por una credencial de lectura en el entorno aislado de recuperación. Validar primero el manifiesto y autenticar íntegramente cada componente; sólo después ejecutar `pg_restore` o extraer archivos. Usar PostgreSQL 18, revisión/esquema compatibles y claves custodiadas. Restaurar a una base nueva/volumen nuevo con red y efectos externos bloqueados; no arrancar el PMS operativo, correos, ARCA o Channex. No usar el botón antiguo de test de restore que escribe un esquema en la base operativa.
7. Comparar tablas/cantidades, contenidos/adjuntos y referencias, secuencias y restricciones, roles/permisos, configuración/secretos pendientes, accesos actuales, sesiones y reconciliación fiscal/OTA antes de habilitar operación. El código contiene un laboratorio ficticio que acredita el mecanismo; todavía no un recuperador productivo aprobado ni una restauración real.
8. Sólo después de medir una copia real/restauración, acordar frecuencia, semanales/mensuales, retención, cuota necesaria, alertas independientes fuera de Railway y prueba con el origen caído. El tope inicial de 5 GiB y la protección de 14 días pueden impedir una cadencia alta: no ajustar silenciosamente ni borrar copias retenidas.

## Validación reproducible

`node --test script/maran-offsite.test.mjs` comprueba guardas, cifrado, alteraciones, inventario, contador diario y cliente R2 con transporte simulado. `script/maran-offsite-fixture.py` crea una base PG18 **propia y sólo con socket Unix**, nunca lee `DATABASE_URL` ambiental, inventa esquemas privados/relaciones/blob/secuencias y archivos, usa exactamente el productor candidato y restaura los componentes autenticados en otra base vacía del laboratorio. También prueba descarga alterada sin manifiesto final, bucket lleno e intentos agotados; elimina el clúster al terminar.

`Dockerfile.maran-backup-test` y el workflow dedicado ejecutan el laboratorio con `--network none`, sin secretos ni configuración de producción. Un job separado compila la imagen candidata y verifica que el comando queda deshabilitado; no publica imagen ni inicia el PMS. Las pruebas no acreditan acceso/tamaños de la instalación efectiva, entrega productiva, custodia humana, monitorización externa o RPO/RTO reales.
## Claves de datos de integraciones

Las nuevas capturas incluyen las claves efectivas de pagos en línea y Google
Business dentro de `recovery.json.enc`, junto a las de RR. HH., TOTP y Channex.
Se guardan como `ONLINE_PAYMENTS_ENCRYPTION_KEY` y
`GOOGLE_BUSINESS_ENCRYPTION_KEY`. Si un proveedor usa el fallback histórico de
`SESSION_SECRET`, se conserva ese material bajo el nombre propio del proveedor;
al recuperar, se puede generar una clave de sesión nueva y asignar los valores
recuperados a las variables de datos correspondientes. No se incorpora una
variable `SESSION_SECRET` ni credenciales OAuth/API de ejecución a la cápsula.

Las claves opcionales ausentes sin fallback mantienen compatible el perfil
anterior; una clave efectiva inválida detiene la captura antes de consultar la
base o R2. El contenedor mantiene el cifrado independiente, los límites y el
formato de cápsula existente. Este cambio cubre capturas futuras: no modifica
los archivos ya guardados. Custodiar también las versiones históricas y las
credenciales de infraestructura/proveedores en el gestor privado.
