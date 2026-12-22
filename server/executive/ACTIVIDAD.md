# Executive 2C.4 · Espera de baja actividad

Laboratorio sintético sobre fd1c95ea5bfdd2e5bcb8c01a07e044b5451f1a74. El objetivo es comprobar cuánto protege al PMS esperar antes de leer Revenue, qué ocurre si el PMS vuelve a trabajar durante la captura y qué evidencia queda si no hay oportunidad. La prueba no habilita un piloto.

## Decisión por corte

`quietCapture` es una invocación explícita para el corte civil del día en el laboratorio. No hay registro de tareas al importar, cambios de arranque ni integración con el ejecutor periódico. Se conserva `tick` como referencia. No hay migración, permiso nuevo, tabla operativa nueva ni modificación del motor de Revenue. Sólo el preparador tiene privilegios para generar actividad sintética.

- Apagado retorna antes de conectarse. En ejecución, `activityAccess` reutiliza los controles de origen, laboratorio, configuración, identidad, estructura y autorización. El observador toma una sesión adicional del pool con transacciones de sólo lectura y límite de sentencia de 500 ms. Al terminar se descarta esa sesión. No mantiene una transacción mientras espera.
- El trabajador observa en `pg_locks` si otras sesiones tienen o esperan bloqueos sobre tablas ordinarias o particionadas de public en la misma base. Excluye el prefijo executive_ y sus propios PID. No lee consultas, usuarios ni valores de negocio para decidir si hay actividad. Carece de permisos de escritura sobre las tablas operativas. Un mantenimiento o una transacción ociosa abierta pueden provocar una postergación conservadora.
- Se prueban sondeos cada 25 ms y 100 ms seguidos sin actividad observada, hasta 4 segundos desde el horario previsto, con un máximo de tres intentos de captura. Son parámetros comprimidos de prueba. El tiempo se limita con el reloj civil y un contador monotónico. Reiniciar fuera de plazo no repone el presupuesto. Las pruebas de agotamiento reducen el límite a un intento o el plazo a 550 ms, según el caso.
- `activityTick` pasa un único corte al ejecutor de 2A. Vuelve a comprobar la autorización, el diario y la unicidad. Usa el mismo bloqueo transaccional de captura sin espera y la misma conexión de lectura repetible para Revenue y la escritura de la fotografía. Sólo las consultas del observador de actividad usan otra sesión durante el cálculo. No se invoca el modelo experimental filtrado de 2C.3.
- Se vuelve a comprobar actividad antes de Revenue, después del cálculo y después de insertar, antes de confirmar. Durante la captura el observador avisa si detecta una operación, aunque haya finalizado al siguiente control. Si se detecta actividad se revierte la transacción del intento y se conserva el fallo en el diario independiente. El siguiente intento exige otra espera de baja actividad. No se suspende al PMS ni se mantiene abierta una fotografía mientras se espera su turno.
- Los intentos cancelados conservan `activity:DETECTED` o `activity:DEADLINE`. Una fotografía postergada por actividad en la misma invocación lleva `activity:DEFERRED`. Los huecos terminales distinguen ausencia de intervalo (`activity:NO_QUIET_WINDOW`), interrupción (`activity:INTERRUPTED`) y plazo vencido (`activity:EXPIRED`). El horario programado y el observado se conservan por separado. Eventos intermedios, cantidad de sondeos y duración figuran en los registros del ensayo. Una espera sin intento no escribe un evento por sondeo.
- Un corte ya confirmado o con hueco se respeta. El diario sigue resolviendo los intentos guardados y pendientes de cierre según 2A. La prueba de reinicio de esta etapa reemplaza el proceso hijo después de un corte confirmado y de otro perdido. No simula un nuevo fallo de infraestructura. El descubrimiento de huecos de días pasados sigue en el mecanismo original de 2A, fuera de esta llamada individual.

La cancelación es cooperativa. El observador comparte el bucle de eventos del hijo con el cálculo. No puede interrumpir JavaScript síncrono, deshacer el consumo anterior o eliminar la carrera entre la última comprobación y COMMIT. Las operaciones breves, sin bloqueo de tabla visible o de otro esquema pueden escapar. La ventana limita la admisión y los puntos de control. No garantiza que la reversión, el registro o la respuesta terminen en el mismo milisegundo. Se conservan los límites de la prueba de 2A de 4 s por sentencia, 500 ms de espera de bloqueo y 15 s por transacción. Una pérdida de la sesión observadora interrumpe el ensayo. Un fallo técnico o de autoridad requiere investigación y no se clasifica como intervalo ocupado.

## Diseño de medición

Los tres perfiles se ejecutan en serie. El de 24 habitaciones usa el esquema común sintético. Los de 72 y 150 utilizan la preparación Xenia de prueba. En cada clúster se preparan dos bases equivalentes con el mismo conjunto sintético, historial de asignaciones y cambios diarios. Cada una tiene su trabajador separado. La fecha de las operaciones del PMS permanece fija en cada comparación. Para el trabajador se simulan cortes desde el 1 de marzo de 2027 a las 04:30 de Buenos Aires. Su reloj avanza con tiempo monotónico muestreado cada 5 ms y puede atrasarse durante el cálculo síncrono. El reloj de PostgreSQL permanece real. El ensayo no modifica la zona admitida por Revenue ni la procedencia de la moneda.

Por tamaño se deja un par de calentamiento sin carga coincidente. Cada jornada medida usa un orden pseudoaleatorio reproducible, con semilla 2404 más el número de habitaciones. Se barajan las variantes y el orden de tres ventanas por variante, con captura, control sin captura y repetición del control. El hijo permanece disponible en ambos controles. Se usa siempre el primer control designado como denominador, independientemente de su posición en el orden o de su resultado.

| Serie | Trabajo por tamaño | Qué se compara |
| --- | --- | --- |
| reference | 12 cortes | Captura inmediata con Revenue vigente, como la referencia de 2C.3 |
| trial | 12 cortes | Mismo Revenue con espera mientras ya opera el PMS |
| late | 6 cortes | Ráfaga de trabajo del PMS que comienza al recibir la primera señal de lectura del trabajador con espera |

En reference y trial la solicitud se envía 80 ms después de la barrera de arranque. Se mantiene la carga otros 550, 750 o 1150 ms según tamaño y termina el ciclo en curso. El hijo puede terminar después. En late la ráfaga dura 350 ms más el fin del ciclo en curso. Se alternan uno y dos ciclos concurrentes. Se miden llamadas a almacenamiento y serialización de Planning, disponibilidad, búsqueda, alta y cambio de reserva, lectura y escritura de Caja. Se revierten las transacciones del preparador. Se controlan trece tablas mediante huellas. Las secuencias pueden avanzar. No se incluyen HTTP, interfaz, usuarios reales ni un hotel en producción.

El evaluador calcula percentiles por rango más cercano de todas las muestras de cada operación, tamaño y concurrencia. Se informa la ventana entera y, para reference y trial, las operaciones iniciadas desde la solicitud hasta la duración medida dentro del hijo, recortando los controles al mismo intervalo relativo. Este último intervalo incluye la espera y puede abarcar toda la carga. En late se informa la ráfaga completa. El tiempo acumulado de sondeos incluye ida y vuelta y planificación en Node. Puede solaparse con Revenue. RSS es el valor del hijo al responder. No estima la memoria incremental ni el pico del hotel.

Se mantiene el objetivo de incremento de p95 inferior al 5% frente al control designado por operación. Se informa también cuántas repeticiones sin captura difieren en valor absoluto al menos 5%. La dispersión y el bajo número de ventanas, especialmente las tres por concurrencia en late, limitan cualquier atribución causal. No se descartan las muestras adversas. Los dos perfiles de carga condicionada determinan el resultado. Código 2 significa objetivo incumplido y código 1 indica evaluación incompleta o fallida.

En los casos dirigidos se inyectan transacciones de reserva y Caja de duración fijada por el preparador, sin depender de la respuesta de Executive. Se prueban actividad previa, intermitente, tardía, muy breve, continua y agotamiento, además de reinicio, vencimiento, apagado, continuidad incorrecta, revocación antes y durante la espera y estados congelado y restaurado de Xenia. Las fotografías del candidato se comparan contra una captura inmediata de la otra base, incluyendo el documento completo salvo los dos instantes de observación. El porcentaje de cortes perdidos de un guion deliberado de fallos no estima la disponibilidad de un hotel.

## Reproducción y reversión

En una copia privada sin credenciales ni archivos de hoteles, con dependencias instaladas, Node 24 y binarios de PostgreSQL 17 en PG_BIN, usar un usuario sin privilegios del sistema. Colocar el tsconfig.executive-lab.json entregado en la raíz de la copia para la segunda verificación de tipos.

```bash
lab_exec() {
  env -i PATH="$PG_BIN:$PATH" HOME=/tmp NODE_ENV=test XENIA_PG_BIN="$PG_BIN" "$@"
}
logs=$(mktemp -d)
lab_exec node script/build-xenia-pms.mjs --schema-only
lab_exec node --import tsx --test --test-concurrency=1 server/executive/{capture,base,recovery-access}.test.ts server/xenia-pms/{core-model-upgrade,commercial-followup,recovery}.test.ts
for n in 72 150 24; do
  lab_exec env EXECUTIVE_ACTIVITY="$n" node --import tsx --test --test-reporter=spec server/executive/activity.test.ts >"$logs/$n.log" 2>&1 || exit 1
done
node --check server/executive/activity-report.mjs
node server/executive/activity-report.mjs "$logs" >"$logs/report.json"
echo "$?"
npm run check
node_modules/.bin/tsc -p tsconfig.executive-lab.json
```

La reversión consiste en dejar de invocar la prueba y volver al código base en una copia de laboratorio. Las tablas y los formatos no cambian. El ejecutor anterior conserva fotografías y huecos. Los nuevos motivos son texto y la versión anterior puede clasificarlos como inesperados al supervisar reintentos agotados. No se ensayó una reversión de producción. Las bases del ensayo se descartan. No hay acciones que realizar en Maran, Xenia PMS, Central, asistente o recuperador.
