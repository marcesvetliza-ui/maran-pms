# 2D.2 · Diagnóstico de las fases de Executive

Base c73aea124cd84036c03181f2b14aaa0e20829dda. Ensayo sintético local sobre la preparación 2D.1-R. Se conservan hotel-input/2, los dos motores de lectura existentes (Revenue y su desglose 2A), las identidades, los roles, el horizonte de 400 fechas, los límites por transacción y la conservación de versiones. La entrada de pruebas permanece desactivada sin las variables de laboratorio.

## Qué se aísla

En Linux, el preparador fija su afinidad antes de crear cada clúster privado. Los procesos heredados del PMS y sus sesiones PostgreSQL usan CPU lógicas 0 y 1. Los procesos de medición de Executive y su PostgreSQL usan 2 y 3. El lector de Executive consume CPU del lado PMS en su sesión SQL de origen. El experimento comprueba las máscaras de los servidores y de los backends medidos. Para el ensayo principal se inician dos hijos por establecimiento con taskset. El cálculo recibe credenciales exclusivamente históricas. En el prefacio de equivalencia se reutilizan los procesos efímeros de 2D.1-R sin esta separación de afinidad para los hijos. El prefacio queda fuera de las ventanas medidas.

Afinidad limita dónde se ejecuta un proceso. La cuota global, cachés, RAM, almacenamiento y otros usuarios de CPU siguen compartidos. Los sockets Unix privados excluyen latencia de red entre hosts. No hay réplica ni cuotas de RAM independientes. La comparación entre ensayos de distintas etapas tiene valor descriptivo. No hay un brazo simultáneo con afinidad libre que permita estimar un efecto causal exclusivo de la afinidad.

## Diseño

Tres Xenia custom de 66, 150 y 300 habitaciones, sin datos reales. En cada hotel se verifica primero un corte convencional contra el motor. Se precalienta la carga operativa y se registra una ráfaga durante el arranque de los dos hijos. Es una observación única por hotel y queda fuera de la decisión de p95. Sigue un calentamiento de dos bloques completos. Después se ejecutan 48 bloques por hotel, doce por cada combinación de una o dos secuencias y llegada previa o tardía. Cada bloque conserva la misma población y fecha civil en sus seis ventanas. Los cambios del calendario a través de los bloques no representan ventas nuevas.

* Cada bloque comienza y termina con una ventana sin trabajo de Executive. Se sortea por semilla cuál es el control de referencia y cuál la repetición. Ambos conservan los procesos residentes. Sin seleccionar ventanas según latencia.
* Entre ambos controles se ejecutan, en orden de dependencia, extracción, transferencia diagnóstica, escritura y cálculo. El orden fijo puede introducir efectos de caché y de posición. Una pausa de 40 ms separa ventanas. Sólo se inicia otra cuando el trabajador y las sondas actuales terminaron.
* La extracción usa la función read original, una conexión repetible de sólo lectura, autorización y ocho proyecciones. Incluye transferencia del origen al lector. sourceWindowMs abarca desde antes de adquirir conexión hasta su cierre. connectedMs es la parte adquirida hasta después del COMMIT. extractMs comprende consultas, recepción y proyección. El adaptador conserva en memoria la entrada de ese corte.
* La transferencia diagnóstica serializa esa entrada y la envía al destino mediante SELECT octet_length sobre texto. Se contrasta la cantidad de bytes. El tiempo de ida y vuelta incluye protocolo y ejecución local. No mide ancho de banda de Railway. La prueba mantiene una conexión histórica adicional dentro del límite del rol.
* La escritura invoca preserve con la entrada ya leída, por lo que mide autorización de destino, diario, nueva serialización y transmisión, inserción JSONB y confirmación. El diario empieza aquí en el experimento dividido. No usar este orden como protocolo de captura tolerante a fallos. La transferencia diagnóstica duplica un envío deliberadamente. No sumar su tiempo al de escritura ni restar medianas para estimar el disco.
* El hijo de cálculo llama a calculate y reutiliza su pool. Incluye la lectura de historia, hidratación temporal, motor y almacenamiento de resultados. read, preserve y calculate conservan sus valores por defecto para el recorrido 2D.1-R. Las mediciones separadas describen escenarios con procesos residentes, no el trabajo diario completo de un único proceso en frío.
* Se compara el objeto completo de 400 fechas en cada hotel al inicio y en los bloques 1, 25 y 48. Se verifica el número de entradas, finales y salidas, y la huella de trece tablas antes y después de la serie. La comparación económica no recorre los restantes cortes. Las pruebas convencionales de errores, restauración e idempotencia se ejecutan aparte.

## Sondas y decisión

Se reutiliza load de performance-pms.fixture.ts. Cada secuencia repite durante al menos 350 ms operaciones de almacenamiento, serialización y reversión de la transacción. Incluye Planning, disponibilidad, búsqueda, creación y modificación de reserva, lectura y escritura de Caja. Mide sólo esas operaciones. No recorre HTTP, check-in, check-out, múltiples usuarios físicos ni una jornada real. En llegada previa se lanza la carga 65 ms antes de pedir la fase. En tardía se lanza inmediatamente después del envío de la orden IPC. El tiempo efectivo de inicio puede diferir. Se cruzan las marcas de tiempo de cada operación con el intervalo real del trabajador en el reloj monotónico del mismo host. overlap cuenta intersecciones, startedDuring inicios dentro de fase y exposedBlocks los bloques con al menos una intersección.

Se usan **todas** las muestras de cada ventana para conservar el criterio de 2D.1, incluso las que no coinciden temporalmente. Las fases cortas especialmente pueden diluirse. No se atribuye un efecto a una operación sin exposición. Se informa p50, p95, p99 y máximo de rango más próximo. P95 activo dividido por p95 del control de referencia menos uno, en porcentaje. Todo aumento de al menos 5 % marca incumplimiento. El mismo cálculo entre controles mide deriva, señalada en valor absoluto desde 5 %. Los mismos 84 pares de controles se reutilizan para las cuatro fases. Hay 336 comparaciones, correlacionadas. Cada intervalo de 95 % usa 1.000 remuestreos emparejados de los doce bloques completos, con semilla fija. Son exploratorios, sin corrección por multiplicidad. La incertidumbre, controles inestables, pocos solapamientos o falta de potencia no acreditan prioridad. Ningún resultado del evaluador habilita un piloto.

## Recursos

CPU Node en milisegundos de proceso. Los ticks del backend Linux se convierten con CLK_TCK, con baja resolución para fases cortas. Los contadores de cada backend son parciales durante la conexión, sin el arranque, cierre ni los procesos auxiliares. En cálculo terminan antes del commit. RSS al finalizar la fase incluye memoria compartida y retenida. No es un pico ni es aditiva entre procesos. Los contadores read_bytes y write_bytes de /proc miden E/S atribuida al proceso. Un cero puede significar caché o escritura diferida. Se complementan con cambios de WAL por clúster y estadísticas acumuladas de PostgreSQL por base que incluyen preparaciones, sondas, oráculos y controles dentro del tramo medido. Pueden reflejar demoras de actualización. No representan bytes facturables ni IOPS físicos por fase. La CPU del proceso PMS incluye el coordinador. Las tasas cuentan ciclos de siete operaciones por segundo durante la ráfaga, sin extrapolar concurrencia real. El retraso del bucle es la máxima demora del temporizador de 5 ms de la sonda.

## Reproducción

Linux con CPU lógicas 0–3 disponibles, taskset en /usr/bin, /proc legible para los procesos propios, cgroup v2, Node 24 y PostgreSQL 17 con pg_dump y pg_restore. Usuario sin privilegios, copia local descartable con dependencias instaladas y sin credenciales. Usar PG_BIN como ruta del directorio de binarios. El tsconfig adicional del paquete se coloca junto a tsconfig.json. Ejecutar las fases en serie, sin compilar en paralelo con la medición.

```bash
set -e
lab_exec() {
  env -i PATH="$PG_BIN:$PATH" HOME=/tmp NODE_ENV=test XENIA_PG_BIN="$PG_BIN" "$@"
}
dir=$(mktemp -d)
mkdir -p "$dir/logs"
lab_exec node script/build-xenia-pms.mjs --schema-only
lab_exec node --import tsx --test --test-concurrency=1 server/executive/{capture,base,recovery-access}.test.ts server/xenia-pms/{core-model-upgrade,commercial-followup,recovery}.test.ts
lab_exec env EXECUTIVE_D1_TEST=1 D1_FUNCTIONAL=1 node --import tsx --test --test-reporter=spec server/executive/d1.test.ts
lab_exec npm run check
lab_exec node_modules/.bin/tsc -p tsconfig.executive-lab.json
lab_exec env EXECUTIVE_D2_TEST=1 node --import tsx --test --test-reporter=spec server/executive/d1.test.ts >"$dir/logs/experiment.log" 2>&1
status=0
node server/executive/d2-report.mjs "$dir/logs/experiment.log" >"$dir/report.json" || status=$?
echo "$status"
```

El corredor usa d1.test.ts como punto de entrada y conserva el nombre de su prueba. Se reconocen los datos de la nueva etapa por el prefijo D2. El evaluador exige el recorrido completo. Devuelve 1 para evidencia incompleta, 2 ante incumplimientos y 3 para un resultado inconcluso sin incumplimientos puntuales. D2_SMOKE=1 reduce la serie a cuatro bloques y sólo sirve para depurar.
