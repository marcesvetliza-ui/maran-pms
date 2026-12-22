# Executive 2C.5 · Detección y cesión ante actividad tardía

Ensayo optativo sobre b0b98e5a8f1870be3aa8b980cfaea8605e8a5f5d. La pregunta es si adelantar la detección reduce la interferencia del cálculo con el trabajo del PMS. El único cambio de estrategia probado consiste en separar el sondeo durante la captura. Se conserva Revenue sin el filtro experimental de 2C.3. No hay integración con el PMS, programador, servicios, cambios de permisos, modelo común o recuperación.

## Variantes

- **reference** usa el sondeo de 2C.4 en el bucle del hijo que calcula Revenue. La instrumentación añade marcas temporales.
- **trial** crea un Worker de Node por intento dentro del hijo, después del control de autorización y del primer control en la conexión de captura. El hilo abre la conexión de PostgreSQL con el mismo rol sintético y modo de sólo lectura. Usa el mismo SELECT sobre pg_locks con exclusión por PID. No recibe texto SQL del usuario. La carga se inicia tras su arranque. Se verifica de nuevo la actividad antes de señalar la lectura y se espera el cierre del hilo antes del control final y la confirmación. El ensayo incluye el coste de crear y cerrar el hilo en cada intento.
- Las dos variantes utilizan el mismo período nominal de 25 ms, espera de baja actividad de 100 ms, plazo sintético de 4 s y hasta tres intentos. El observador de espera sigue disponible mientras existe el hilo. La variante separada puede ocupar una tercera sesión además de la de observación inicial y la de captura. Los datos económicos se leen exclusivamente desde la transacción fijada por 2A.
- Una señal del hilo se encola. El proceso que calcula necesita volver a procesar eventos o llegar a un control para ceder. Se conserva la comprobación de actividad en la propia transacción. La primera detección puede proceder de la comprobación interna (pinned), del observador original (local) o del separado (thread). Las fases de cancelación, reversión y registro usan el mismo circuito de 2C.4. No se interrumpe PostgreSQL por la fuerza ni se pausa al PMS.

## Diseño y límites

Se reutiliza el preparador aislado de 2C.4. Sólo el preparador puede generar cambios operativos sintéticos. Se ejecuta una base gemela por variante, con el mismo escenario y fecha civil. Se baraja el orden con semilla fija. Cada perfil incluye calentamiento, dos cortes con actividad previa, seis pares de ráfagas tardías y los casos dirigidos anteriores. En los casos dirigidos, la comparación económica se hace contra la captura inmediata. La frecuencia de fallos provocados no estima la de un establecimiento.

En cada ráfaga tardía el padre arranca uno o dos ciclos del PMS al recibir la primera señal de lectura, durante 350 ms más el final del ciclo. No espera a que Executive detecte o ceda. La creación de una reserva, su cambio, las lecturas de Planning, disponibilidad, búsqueda, lectura y escritura de Caja utilizan almacenamiento del PMS y serialización dentro de una transacción revertida. Cada par tiene dos controles por variante sin captura y con el trabajador disponible. Se usan tres ráfagas por nivel de concurrencia y tamaño. El orden de variantes y controles cambia. No se mide la experiencia de interfaz, HTTP ni tráfico de hoteles.

El evaluador usa percentiles de rango más cercano sobre las muestras de cada operación, tamaño, variante y concurrencia. Para el objetivo se compara contra el control designado sin elegir el más favorable. El control repetido mide variación. Se exige un incremento de p95 inferior al 5%. El código de salida 2 indica incumplimiento del objetivo o ráfaga omitida por la variante separada. El código 1 indica evidencia incompleta o error. Un ensayo favorable tampoco habilita un piloto. Las comparaciones de esta etapa corresponden a ráfagas tardías. Los dos cortes previos por tamaño son comprobaciones funcionales.

## Lectura de tiempos

Las marcas usan process.hrtime.bigint en la misma máquina Linux, sin depender de la fecha sintética. Milisegundos en todos los campos temporales. Cada fila de tiempos.csv corresponde al primer intento de una ráfaga. Las omisiones se cuentan aparte y no se imputan como ceros.

| Campo | Definición |
| --- | --- |
| detection | Desde el inicio de la carga en el padre hasta la primera respuesta positiva, registrada en el hilo que la observa. Incluye la preparación inicial del ciclo. No es el instante exacto de adquisición del primer bloqueo. |
| stop | Desde el inicio de la carga hasta el punto en que el capturador lanza la cancelación y abandona el trabajo económico del intento. |
| reaction | De la detección al abandono del cálculo. Incluye la espera para que el hilo principal procese la señal. |
| release | Desde el inicio de la carga hasta el retorno de la cancelación después del rollback y del diario independiente. Es una cota conservadora para el fin de la transacción. El cierre del observador y los reintentos pueden consumir recursos después. |
| rollbackAndJournal | Diferencia entre release y stop. |
| mainCpuAfterSignal | CPU de usuario y sistema del hilo principal entre detección y release. Se leen los campos 14 y 15 de /proc/self/task/PID/stat y se convierten con CLK_TCK. La resolución es 10 ms con 100 Hz. Un cero puede significar menos de un tick. |
| processCpuAfterSignal | CPU del proceso hijo completo en ese intervalo, incluye observador, bibliotecas y otros hilos. No incluye PostgreSQL. |
| wall y totalCpu | Tiempo de respuesta y CPU del hijo para el corte completo, incluida la espera y el reintento. |

Las marcas se toman consecutivamente, con coste de instrumentación. El instante de detección precede a la entrega del mensaje al hilo principal. El fin de la cancelación no prueba que el servidor haya recuperado toda su capacidad. Para evaluar esa cuestión se conservan las latencias de las operaciones y el consumo posterior a la detección. El tiempo real del corte y su observación económica continúan registrados según 2C.4. El cálculo de demoras de este ensayo no usa el reloj simulado.

## Reproducción

Desde una copia de laboratorio en Linux con dependencias del proyecto, Node 24 con soporte nativo de TypeScript, getconf, /proc y PostgreSQL 17 en PG_BIN. No usar archivos de hoteles ni credenciales reales. El preparador crea el clúster descartable y genera las conexiones. Usar un usuario del sistema sin privilegios. Colocar tsconfig.executive-lab.json de la entrega junto al tsconfig.json del proyecto.

```bash
lab_exec() {
  env -i PATH="$PG_BIN:$PATH" HOME=/tmp NODE_ENV=test XENIA_PG_BIN="$PG_BIN" "$@"
}
logs=$(mktemp -d)
lab_exec node script/build-xenia-pms.mjs --schema-only
lab_exec node --import tsx --test --test-concurrency=1 server/executive/{capture,base,recovery-access}.test.ts server/xenia-pms/{core-model-upgrade,commercial-followup,recovery}.test.ts
for n in 24 72 150; do
  lab_exec env EXECUTIVE_YIELD=1 EXECUTIVE_ACTIVITY="$n" node --import tsx --test --test-reporter=spec server/executive/activity.test.ts >"$logs/$n.log" 2>&1 || exit 1
done
node --check server/executive/yield-report.mjs
node server/executive/yield-report.mjs "$logs" >"$logs/report.json"
echo "$?"
npm run check
node_modules/.bin/tsc -p tsconfig.executive-lab.json
```

Para revertir, dejar de invocar la opción experimental y volver al commit de 2C.4 en la copia de laboratorio. No se cambian tablas, datos históricos, concesiones ni procedimientos de instalación. No se probó una reversión en producción. No hay acciones pendientes en otros componentes para reproducir el laboratorio.
