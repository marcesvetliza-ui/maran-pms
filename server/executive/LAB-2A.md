# Executive 2A · HISTORIA SINTÉTICA DE LABORATORIO

Base 8bb45e4a682ab5a2f3e9f7104a068c65c5c8ae63. Sólo para ensayos.
La lectura de d4bcf5ab3644922f568e296f72723b72702a1718 (#396) no mostró
cambios en los contratos de datos usados. La rama conserva su base 1A.

## Reproducción

Usar un checkout aislado con Node 24, dependencias del lockfile y PostgreSQL
17.12, incluyendo pg_dump y pg_restore. Ejecutar como usuario sin privilegios
de sistema. No usar archivos de configuración ni conexiones de hoteles. Desde
la raíz del checkout, con XENIA_PG_BIN apuntando al directorio de binarios:

    node script/build-xenia-pms.mjs --schema-only
    env -i PATH="$XENIA_PG_BIN:$PATH" HOME=/tmp NODE_ENV=test XENIA_PG_BIN="$XENIA_PG_BIN" \
      node --import tsx --test --test-concurrency=1 server/executive/capture.test.ts

Para repetir el conjunto de regresiones desde una copia limpia, preparar
también el CLI de actualización del modelo. El primer comando es necesario
para las pruebas que lo ejecutan desde dist. Usar Bash:

    node script/build-xenia-pms.mjs --schema-only

    env -i PATH="$XENIA_PG_BIN:$PATH" HOME=/tmp NODE_ENV=test XENIA_PG_BIN="$XENIA_PG_BIN" \
      node --import tsx --test --test-concurrency=1 server/executive/{capture,base}.test.ts \
      server/xenia-pms/{core-model-upgrade,commercial-followup,recovery}.test.ts
    npm run check

El tsconfig general excluye pruebas. Para comprobar también sus tipos se adjunta
una configuración suplementaria en la entrega. Colocarla en la raíz y ejecutar
node_modules/.bin/tsc -p tsconfig.executive-lab.json.

El fixture crea, detiene y descarta PostgreSQL en un socket Unix local privado.
Sólo crea datos de prueba en esas bases. No se usa un programador del PMS.
No hay despliegue, publicación, cambios de dependencias ni migración global.

## Contratos y permisos

1. El preparador de pruebas instala el modelo compartido, ejecuta prepareExecutive,
   prepara el rol restringido executive_lab_worker y llama a prepareCapture.
   Se comprueban el destino de laboratorio, identidad 1A, catálogo real, triggers,
   función y firmas físicas de la versión. Una preparación repetida no concede
   permisos revocados. Las firmas son específicas de la representación probada.
2. executive_capture_access controla el permiso técnico por rol y OID de base
   dentro del clúster descartable. can_inspect no lo concede. El preparador usa
   otro rol para cambiar tarifas, permisos y categorías. El rol técnico sólo
   puede leer las fuentes necesarias, sin DML operativo ni escritura directa
   en las fotos. El OID no sustituye una autoridad externa de continuidad.
3. executive_record es una función SECURITY DEFINER limitada a acciones de
   intentos e inserción. Usa nombres cualificados, search_path fijo, usuario
   de sesión y origen de laboratorio. El dueño ejecuta la protección Xenia
   sin conceder UPDATE sobre recovery_state al capturador. El procedimiento
   comprueba la autorización final mediante FOR SHARE. Una revocación ya
   confirmada durante REPEATABLE READ aborta la publicación con 40001.
   Una revocación que llega después del bloqueo final espera al cierre.
   Se supone un preparador y un trabajador de laboratorio confiables.
   No hay protección contra el propietario de base o un superusuario.
4. executive_attempts persiste inicio y resolución en transacciones separadas.
   executive_photos conserva un documento JSONB por corte y conjunto, versión
   1, enlazado al intento con clave foránea. No hay edición ni correcciones
   automáticas. Una versión futura requerirá nuevo contrato explícito.
5. Las funciones de laboratorio son los únicos puntos de entrada. runLab
   arranca sólo por invocación explícita, retorna una función de parada y
   no instala cron. Con enabled=false no obtiene conexión. Con revocación
   detectada detiene el bucle. Para revertir, detenerlo, omitir la invocación
   y volver al código base 1A conservando las tablas. Ninguna acción en
   Maran, Xenia PMS, Central, asistente o seguimiento comercial.

## Corte, transacción y límites

Se evalúa un calendario civil IANA por hotel. Se toma la primera aparición de
una hora repetida. Una hora inexistente genera un hueco. La ventana no cruza
el fin del día. El inicio de seguimiento se configura explícitamente para el
ensayo. Se revisan los 400 días anteriores como máximo y el día actual.
Una fecha de inicio más antigua no impide capturar hoy. No se purgan fotos
ni se revisan automáticamente huecos anteriores a esa ventana. No se crean fotos atrasadas
a partir de reservas actuales. Los intentos conservan reloj físico de base y
la foto distingue observación del reloj controlado y del servidor.

Revenue usa todayArgentina(). Se verifica su igualdad con la fecha local antes
y después de valorar. Una diferencia rechaza el corte sin modificar Revenue.
Esto restringe las horas y zonas utilizables. El ensayo de 30 días controla
Date en el proceso de prueba, sin cambiar el reloj PostgreSQL.

La captura usa withRepeatableReadDatabaseTransaction del PMS. Dentro de ese
contexto identifica el PoolClient adquirido por Drizzle por pg_backend_pid()
y comprueba el aislamiento. La prueba intercepta las consultas del pool y
comprueba las seis lecturas reales de computeRevenueBoard y la inserción en
el mismo cliente entre BEGIN y COMMIT. No usa endpoints, ensureTodayPaceSnapshot
ni el capturador de pace del PMS. El acoplamiento a processID de pg y al
contexto de server/db.ts requiere repetir la prueba ante cambios del driver.

El inicio serializa la reserva de intento con pg_try_advisory_xact_lock.
La captura toma otro bloqueo transaccional sin espera por conjunto y fecha
antes de leer Revenue. La configuración de identidad es única por base.
La clave primaria resuelve carreras residuales. Ante error se consulta desde
otra transacción si ya existe fotografía y se registra el resultado. En un
reinicio se concilia la foto confirmada con su intento pendiente. Intentos
sin foto de más de 35 s se consideran interrumpidos. El límite es tres intentos
por fecha, sin contabilizar busy. El siguiente sondeo reintenta dentro de la
ventana. Se limita cada transacción, incluida la de captura, con transaction_timeout
de PostgreSQL 17 (máximo 30 s), statement_timeout y lock_timeout. El ensayo usa
15 s, 4 s y 500 ms. Se verifica cancelación en puntos de control. Una consulta
ya enviada puede tardar hasta su límite. La adquisición y el registro técnico
son separados. El plazo no equivale a un SLA de extremo a extremo.

## Diagnóstico del ejecutor

El campo reason de los intentos fallidos contiene etapa:código. El callback de
runLab recibe el estado habitual y, como segundo argumento opcional, la causa.
El estado exhausted vuelve a leer la última causa persistida incluso al reiniciar.
Se distinguen calendar:REVENUE_CIVIL_DATE, valuation:MISSING_CURRENCY,
valuation:INVALID_CURRENCY y reconcile:MISMATCH. Sólo se registran códigos
permitidos. Un error no reconocido produce UNEXPECTED en la etapa correspondiente.
No se copian mensajes de excepción ni SQL. Los intentos antiguos no se reescriben.

Durante el diario se escucha el evento error del cliente hasta liberarlo.
Se conserva el primer error de desconexión y se descarta el cliente dañado.
Si la autorización supera transaction_timeout antes de confirmar el inicio,
la supervisión puede informar journal:25P04 sin que exista un intento persistido.

## Contenido económico provisional

- Horizonte de 1 a 400 fechas, salida excluida. Se conserva capacidad operativa,
  bloqueo por habitación única y capacidad neta. No se resta dos veces un
  bloqueo superpuesto. Se sigue assignmentOn y la categoría de la habitación
  física asignada con identificador y nombre al corte. Una categoría sin
  correspondencia se incluye con null. Se excluyen virtuales, inactivas y REUB.
- Firmes en el ensayo: confirmed, web_checkin, checked_in y checked_out sólo
  cuando Revenue lo contabiliza hoy. Provisionales: tentative y pending.
  La clasificación pending representa pendiente de definición para reserved
  y cualquier otro estado activo desconocido. Ninguna regla modifica Planning.
- Se reutiliza resolveNightlyRate, que aplica nightlyReportPrices. Por moneda,
  clase y procedencia se cuentan noches conocidas, estimadas y faltantes.
  Los importes enteros en centavos son null si falta evidencia. Cortesías son
  un subconjunto de noches valoradas y no se suman de nuevo. Noches a cero de
  un prorrateo positivo no se etiquetan como cortesías.
- El modelo de reserva no acredita moneda histórica por noche. El ensayo usa
  moneda del plan al corte o la moneda declarada del fixture si no hay plan.
  Un plan referenciado ausente se rechaza. Sólo se ensayan monedas de dos
  decimales. No se convierten monedas. El escalar de Revenue se compara en
  centavos únicamente cuando hay una sola moneda. Con varias se verifican
  por moneda las categorías contra el agregado hotelero de las mismas noches.
  No hay fuente externa independiente de totales monetarios multimoneda.
- Cada fecha concilia capacidad, noches, cobertura, procedencias y centavos.
  Cada categoría aparece una vez. Cada combinación de clasificación, moneda y
  procedencia aparece una vez por categoría y una vez en el hotel. Se exige
  correspondencia en ambos sentidos. Una diferencia aborta el lote completo. No hay datos personales en el JSON,
  resultados contables, atribución de ventas nuevas ni predicciones.

## Recuperación y medición

Se miden cortes de 400 fechas sobre 100 habitaciones sintéticas, diez categorías
más una sin asignación y 806 reservas del fixture. LAB_SIZE indica incrementos
sobre el punto inicial, que ya contiene fotos de pruebas funcionales. El
marcador -1 es el volcado congelado para recuperación. LAB_CAPTURE mide Node
y el ensayo incluyendo la sonda local. Las cifras de CPU y RSS incluyen el
instrumental y recolección de basura. LAB_ISOLATED usa otra hebra con bucle
independiente. Ambas consultan conteos SQL de habitaciones, reservas y turnos
de caja. No equivalen a latencias de pantallas ni a una prueba de producción.

Xenia usa pg_dump custom y pg_restore transaccional sin ACL en una base vacía.
Se verifican contenido, restricciones, congelamiento, continuidad y revocaciones.
Los permisos de aplicación son filas. Los ACL del clúster no viajan con
--no-acl. No se reactiva el trabajador en el destino. Una transferencia
integral con Central y la reautorización de un titular quedan fuera de 2A.
Maran prueba readBackupSnapshot y renderBackupSql sobre un esquema preparado
desde cero con datos propios de un segundo ensayo. No es una copia externa
automática. No se modifican límites de respaldos. No se acredita capacidad
anual, servicio real ni funcionamiento con otros motores o versiones.
