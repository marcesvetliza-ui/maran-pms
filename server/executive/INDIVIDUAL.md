# Executive 2C.3 · Capturas individuales y análisis de Revenue

Ensayo optativo sobre 7ffc74feb70d72986807d8a6e01572155aee5786. Los cambios se limitan a server/executive. No se cambia el archivo de Revenue, la configuración de un hotel, el recuperador compartido ni el despliegue. Las variantes se ejecutan en procesos hijos locales descartables. Ninguna se registra al arrancar el PMS.

## Preguntas y criterio de decisión

1. ¿Cuánto se demora el PMS cuando coincide una sola fotografía de 400 fechas con una operación? Medir con un ciclo de trabajo y con dos en paralelo.
2. ¿Cuánto se consume en JavaScript y bibliotecas de Node, lecturas, espera de conexión, PostgreSQL, selección de noches, tarifas, construcción, conciliación y persistencia?
3. ¿Sirve descartar las estadías fuera de fecha antes de resolver la habitación de cada noche? La alternativa tiene que superar una comparación exacta de la salida de Revenue y del documento persistido.

Se mantiene el objetivo de aumento de p95 **inferior al 5%** respecto del mismo trabajador inactivo. Se evalúa por hotel, nivel de carga y operación. Se informa la ventana completa y, por separado, las operaciones iniciadas durante la captura. El control se recorta al mismo intervalo relativo de ese par. Se exige cumplir en ambos análisis. No se usa el mejor resultado entre varios controles. La comparación contra el módulo apagado también se entrega en JSON. Un ensayo incompleto o una diferencia económica invalida la medición. Un incremento de al menos 5% da código 2, aunque todas las pruebas técnicas pasen. El cumplimiento por sí solo tampoco autoriza un piloto.

## Reproducción

Desde la raíz de una copia de laboratorio sin credenciales ni archivos de entorno de hoteles, con dependencias del proyecto y un usuario sin privilegios del sistema. Linux con /proc y getconf, Node 24 con process.threadCpuUsage, binarios de PostgreSQL en PG_BIN. Usar el reporter spec de Node 24 sin colores. No pasar DATABASE_URL. El preparador crea los clústeres y las URL internas. El directorio de registros debe ser privado.

```bash
lab_exec() {
  env -i PATH="$PG_BIN:$PATH" HOME=/tmp NODE_ENV=test XENIA_PG_BIN="$PG_BIN" "$@"
}
logs=$(mktemp -d)
lab_exec node script/build-xenia-pms.mjs --schema-only
lab_exec node --import tsx --test --test-concurrency=1 server/executive/{capture,base,recovery-access}.test.ts server/xenia-pms/{core-model-upgrade,commercial-followup,recovery}.test.ts
lab_exec env EXECUTIVE_PERF=72 EXECUTIVE_QUICK=1 node --import tsx --test server/executive/performance.test.ts
for n in 24 72 150; do
  lab_exec env EXECUTIVE_PERF="$n" node --max-old-space-size=2048 --import tsx --test server/executive/individual.test.ts >"$logs/single$n.log" 2>&1 || exit 1
done
node server/executive/individual-report.mjs "$logs" >"$logs/report.json"
# Conservar el código del evaluador. Ejecutar los tipos por separado.
npm run check
# Con tsconfig.executive-lab.json de la entrega en la raíz de la copia
node_modules/.bin/tsc -p tsconfig.executive-lab.json
```

EXECUTIVE_QUICK=1 en individual.test.ts permite una verificación preliminar de tres cortes y no satisface al evaluador. No ejecutar los perfiles completos simultáneamente ni solaparlos con compilaciones o pruebas de regresión. Las cifras de una máquina no deben considerarse estimaciones de rendimiento de otra instalación.

## Diseño y controles

- Tres perfiles de 24/4, 72/8 y 150/12 habitaciones/categorías. El pequeño usa el esquema común en modo Maran y los otros usan Xenia custom. Se reutilizan las reservas sintéticas de 2B. Se agregan tramos de asignación histórica para ejercitar cambios de habitación, sin intentar simular una distribución comercial real ni validar la planificación de esas asignaciones.
- Un clúster de socket Unix privado por perfil. Dos bases del mismo esquema y semilla, con continuidad y OID propios. Mismo identificador comercial y de conjunto para poder comprobar los documentos. Un hijo por base. Cada hijo recibe únicamente la URL del trabajador de su base de laboratorio y parámetros sintéticos. Los procesos quedan inactivos fuera de las peticiones. No hay programador. Los permisos y el aislamiento REPEATABLE READ se comprueban igual que en 2C.2.
- Se extraen los métodos del banco de 2C.2 a performance-pms.fixture.ts. Las operaciones usan DatabaseStorage para Planning, disponibilidad de una habitación, consulta, alta, modificación de reserva, lectura y registro de movimiento de Caja. Se incluye la serialización de respuesta. Cada ciclo usa una transacción del preparador que se revierte. Las secuencias pueden avanzar. El segundo ciclo usa otra habitación y código de prueba. El trabajador carece de privilegios directos para modificar tablas operativas.
- Un corte inicial de calentamiento por variante y doce cortes medidos por variante. Se alternan seis con un ciclo y seis con dos concurrentes. Para cada día se avanza el preparador una sola vez por base. Se compara el contenido de trece tablas antes y después de cada conjunto de ventanas. La comparación entre variantes usa la salida económica, no los identificadores aleatorios de las filas auxiliares.
- Fecha civil de las operaciones y del capturador fijada al mismo día, 04:35 en Buenos Aires. Se comprueba antes y después de cada ventana. El día no cambia durante la comparación. Los temporizadores de intervalos y la hora del servidor PostgreSQL siguen siendo reales. Las escrituras sintéticas usan fechas de estadía fuera del horizonte.
- Para cada variante, día y nivel de actividad se rotan tres ventanas. En off la opción de ejecución está apagada y tick retorna sin tomar conexión. En idle se conserva el trabajador preparado sin invocarlo. En capture se realiza un solo tick. Se comprueba que el backend del capturador no procese sentencias en los dos controles. Ambos hijos ya están cargados. No equivale a medir el ahorro de apagar el proceso completo.
- Duraciones nominales de 550, 750 y 1150 ms según escala. El evento se inicia después de 100 ms de actividad. Se deja terminar el último ciclo y la fotografía. Hay pausas adicionales de 150 ms entre ventanas y 200 ms entre días, además de controles y validaciones. Es una secuencia de capturas separadas, no una espera física de 24 horas. Si el evento supera la ventana nominal, los controles disponen de menos muestras al final. Los registros incluyen las marcas de cada operación relativas al comienzo del evento.
- Los percentiles usan rango más próximo en las muestras agrupadas de las seis rondas. Se conservan también los p95 por ronda. Se clasifican por inicio de la operación. No se compara el p95 agregado de ventanas de diferente población sin separar carga y variante. Los máximos y los porcentajes sobre tiempos pequeños pueden ser inestables. No se simulan peticiones HTTP, conexiones remotas, navegador, múltiples hoteles, cierre de caja ni facturación fiscal.

## Instrumentación y alcance de las inferencias

- La implementación de referencia llama a computeRevenueBoard de server/revenue/metrics.ts. La alternativa se inyecta únicamente desde el ensayo a través del parámetro opcional trialBoard de los hooks de laboratorio. Sin ese parámetro se mantiene la referencia original. La restricción de fixture del capturador sigue siendo obligatoria. No hay un selector configurable en el PMS.
- selection.fixture.ts replica de forma experimental y local el cargador privado, la clasificación de estados y la agregación de la revisión base. Reutiliza assignmentOn, resolveNightlyRate y los demás auxiliares públicos. Antes de construir cada asignación filtra checkInDate ≤ fecha < checkOutDate. Conserva la comprobación original posterior. El número de comparaciones de fecha aún crece con el horizonte por la cantidad de reservas. La reducción buscada es la cantidad de objetos y asignaciones construidos. No mantener esta réplica como segundo motor comercial. Si se modifica la referencia, repetir la validación completa.
- Después de cada pareja se comparan todos los campos JSONB salvo databaseObserved, la marca real de PostgreSQL. Se exige una fotografía completa y un intento completo por corte. Fuera de las ventanas se usa otra transacción de sólo lectura repetible en la base de ensayo para comparar, campo por campo, el resultado compartido con las dos órdenes de selección instrumentadas. Las mediciones de selección y tarifas de ese control no están bajo carga operativa. Los documentos coincidentes no certifican por sí solos que la política comercial de origen sea correcta.
- total es duración de tick, elapsed incluye el intercambio con el proceso hijo y la espera del proceso de operaciones. cpuMs suma CPU de todos los hilos del hijo. threadMs usa process.threadCpuUsage del hilo principal, que incluye JavaScript, V8 y llamadas nativas. active e idle son tiempos del bucle de eventos. Ni la CPU de proceso ni el tiempo activo equivalen a tiempo exclusivo de JavaScript. El máximo RSS incluye Node, tsx, pool y bibliotecas. No incluye el preparador ni PostgreSQL.
- Se fija log_duration exclusivamente para el rol de este clúster descartable. Se suman los registros de duración del PID del capturador entre el inicio y el final de la ventana. El protocolo extendido puede generar registros distintos de análisis, enlace y ejecución. El número de registros no es el número de consultas. Se comprueba el PID en cada adquisición. postgresCpuMs se obtiene del cambio de utime y stime del backend en /proc con la granularidad de CLK_TCK. No incluye procesos auxiliares ni el servidor completo.
- poolMs incluye la entrega al cliente de las adquisiciones asíncronas. Se muestrea pg_stat_activity cada 20 ms aproximadamente durante todos los escenarios usando otra conexión. Se cuentan esperas Lock e IO observadas, sin excluir esperas más breves. El muestreo y el registro añaden trabajo a PostgreSQL.
- boardReadWindow comprende desde el primer envío hasta la recepción de la última de las lecturas solapadas de Revenue. boardSql suma intervalos solapados y no debe restarse al total. El tramo restante de board abarca trabajo de Node, preparación, importaciones y construcción. detailSql comprende las lecturas adicionales del adaptador. build incluye la preparación de categorías y la clasificación, con la conciliación descontada. dispatch comprende la codificación y el envío síncrono con pg. save incluye la espera de respuesta posterior al envío. pgMs, CPU y duración del cliente se superponen. No atribuir el residuo entre ellos a red o bloqueo.
- El rendimiento agregado se calcula sobre un único trabajo efímero por tamaño. No hay gastos externos. El método no acredita un SLA, capacidad anual, alta disponibilidad, reparaciones automáticas de permisos ni un presupuesto de producción. Los resultados de la ventana sin captura y su dispersión deben acompañar cualquier propuesta.
- Reversión de laboratorio mediante el cierre de los procesos, descarte de la fixture y uso de la revisión anterior. No hay tablas nuevas ni migraciones. La copia restaurada de Xenia sigue necesitando aislamiento hasta aplicar la restricción de 2C.1.

## Comprobaciones de la entrega

Las 62 comprobaciones anteriores y los ensayos cortos de 2C.2 y 2C.3 pasaron. En el primer control de tipos faltaba la declaración de process.threadCpuUsage en los tipos de Node del proyecto. Se declaró la firma local en el hijo de prueba y se comprobó la disponibilidad real al arrancar sin agregar dependencias. Pasaron el control completo y el suplementario de Executive. Los archivos nuevos de la prueba se formatearon después del ensayo verificando que el árbol sintáctico de TypeScript no cambiara. La segunda ejecución del evaluador sobre los registros produjo el mismo JSON y código 2. No se repitieron las pruebas de volumen anual.
