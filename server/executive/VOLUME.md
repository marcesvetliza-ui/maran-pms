# Executive 2B · protocolo de laboratorio

Base funcional `392b8d12288e34096e7c888acd66f53d663d2766`. Sólo ensayos optativos.
El PMS no importa estos archivos. Ningún comando requiere una instalación de hotel.
Usar un árbol limpio con las dependencias del proyecto, Node 24, un usuario sin privilegios y un directorio de binarios locales de PostgreSQL 17 con initdb, pg_ctl, createdb, pg_dump y pg_restore. Ejecutar desde la raíz. El adaptador de pruebas proporciona todas las URL a partir de un socket Unix privado. No usar archivos .env ni variables de una instalación.

## Reproducción

```bash
export PG_BIN=/ruta/privada/postgresql/17/bin
lab_exec() {
  env -i PATH="$PG_BIN:$PATH" HOME=/tmp NODE_ENV=test XENIA_PG_BIN="$PG_BIN" "$@"
}
lab_exec node script/build-xenia-pms.mjs --schema-only
lab_exec node --import tsx --test --test-concurrency=1 server/executive/{capture,base}.test.ts server/xenia-pms/{core-model-upgrade,commercial-followup,recovery}.test.ts
npm run check
# Para incluir los tests, copiar tsconfig.executive-lab.json de la entrega a la raíz
node_modules/.bin/tsc -p tsconfig.executive-lab.json
logs=$(mktemp -d)
pids=()
for size in 24 72 150; do
  lab_exec env EXECUTIVE_VOLUME="$size" node --max-old-space-size=2048 --import tsx --test server/executive/volume.test.ts >"$logs/lab$size.log" 2>&1 &
  pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid" || exit 1; done
lab_exec env EXECUTIVE_VOLUME=150 EXECUTIVE_SMOKE=1 node --max-old-space-size=2048 --import tsx --test server/executive/volume.test.ts >"$logs/repeat.log" 2>&1
node server/executive/volume-report.mjs "$logs" >"$logs/report.json"
```

Conservar el código de salida. El evaluador requiere líneas `LAB` del reporter legible de Node 24 (spec). Una excepción o serie incompleta invalida la medición. El código 2 señala un resultado adverso de permisos, latencia o esperas, aunque cada medición termine correctamente. Un resultado favorable tampoco autoriza un piloto. Revisar dispersión, tamaño de muestra y máximos. Nunca levantar los límites para completar un ensayo.

## Método

- Tres procesos y tres clústeres independientes simultáneos. Los tamaños de 24/4, 72/8 y 150/12 habitaciones/categorías permiten variar cantidad de reservas y dispersión entre categorías. Se eligieron para cubrir tres escalas en la máquina disponible, sin pretender representar el parque instalado. El pequeño usa el esquema común sin binding de Xenia. Los otros dos usan instalaciones custom de Xenia. No comparar marcas a igualdad de carga con estos perfiles.
- Semilla 78123, estadías consecutivas por habitación con huecos estacionales, tarifas variables, anticipación corta y cola larga, altas por fecha, cambios de estado, cancelaciones, bloqueos semanales, grupos, cortesías, descuentos, faltantes, precios por noche y legacy, ARS y un subconjunto con plan USD. No es una distribución calibrada. Se conserva la inferencia de moneda de 2A. No sumar monedas. No interpretar reserved como venta firme.
- Reloj civil simulado desde 2027-03-01, 04:35 en Buenos Aires. Cada jornada llama a tick de 2A con inicio fijo, una fotografía de 400 días y Revenue real sobre filas sintéticas. Los tiempos medidos usan reloj monotónico. No se aceleran los temporizadores SQL. Cortes 1, 30, 90, 180 y 365. Se agregan dos intentos de control fallido e interrumpido fuera de la serie y un permiso de inspección revocado. La captura usa otro permiso.
- Límites del ensayo por proceso de 2 GiB de heap V8, 3 GiB de RSS máximo observado, 1 GiB por base medida, 6 GiB libres de reserva y 30 minutos por prueba. Muestreo al comenzar jornadas y al medir tamaños, sin garantía de cortar un pico intermedio. Captura de 15 s, sentencia de 4 s, espera de bloqueo de 500 ms, hasta tres intentos configurados. Una jornada sin complete interrumpe el ensayo. Consultas históricas de hasta 20 s por sentencia.
- El preparador hace las únicas altas operativas del ensayo. Un cliente de ese rol mide consultas SQL aproximadas de agenda de 14 días, disponibilidad de un día, búsqueda indexada, alta y modificación de reserva, suma e inserción en caja. Revierte cada ciclo de escritura. Estas operaciones no reproducen las rutas HTTP, el navegador, los cierres, la validación contable ni toda la lógica de Planning. El worker carece de permisos directos de escritura en las tablas públicas.
- Tres tandas de 80 ciclos sin estructuras y tres con el módulo apagado. Baseline de 80 ciclos con la misma población justo antes de cada captura instrumentada (primera y últimas tres de cada hito posterior). Un ciclo por vez, durante toda la operación en el mismo proceso Node. La muestra de captura depende de su duración. Una pausa del event loop puede afectar a una sola consulta y quedar oculta en el p95. Se registran p50, p95, p99 y máximo por tanda. El informe usa mediana superior de p95 y de diferencias por par, no percentiles globales. Las comparaciones históricas usan el baseline del mismo día. Ruido de caché, GC y carga compartida. Umbral exploratorio de incremento inferior a 5%, sujeto a acuerdo antes de cualquier piloto.
- La opción de repetición ejecuta un hito y diez capturas adicionales sin nuevas altas, alternando el orden de captura y control, con un temporizador de 5 ms para observar pausas del proceso. Compara el contenido de las nueve fuentes y las cuatro tablas de autorización y configuración antes y después. El control es local a esta corrida.
- Consultas experimentales de sólo lectura sobre el único dataset de cada laboratorio. Tres repeticiones por consulta. Se transfiere una foto completa como texto, se extraen dos cortes y las series de hotel y categoría para la misma fecha, y se agregan noches de dos cortes en intervalos comunes de 30, 90 y 365 días. No se emiten indicadores de negocio. Los resultados de las series se miden con caché potencialmente caliente.
- Se informa CPU de Node (usuario + sistema, incluye sondas concurrentes), RSS después de cada tick y máximo acumulado del proceso después de recuperar. No equivalen a CPU o memoria exclusiva de Executive ni incluyen todos los procesos de PostgreSQL. El contador de consultas incluye diario y control. Conexiones y esperas de Lock por muestreo de pg_stat_activity en origen. WAL del clúster entre controles, con preparador y sondas, sin atribuirlo íntegramente a Executive. temp_bytes y deadlocks son contadores acumulados de origen observados. Los índices TOAST están incluidos en TOAST. El tamaño total también incluye mapas internos. No sumar de nuevo TOAST al total.

## Recuperación y límites

- En cada control se restaura en una base nueva del mismo clúster de laboratorio. Los roles del clúster ya existen. Se valida el esquema físico de 1A y 2A incluyendo la función, índices exigidos y triggers correspondientes. Se compara el multiconjunto de filas completas de las seis tablas propias y las nueve fuentes enumeradas en el test, mediante resúmenes por fila ordenados y SHA-256 de la lista. Es una prueba de igualdad de datos sintéticos, no una firma de autenticidad ni una validación exhaustiva de cada módulo. No hay escrituras concurrentes durante la copia. Se rechaza la continuidad y se consulta la política efectiva de PostgreSQL. No se activa ningún destino.
- Xenia usa backupOnline, readRecoveryArchive y restoreRecovery en server/xenia-pms/recovery.ts. Se mide el volcado decodificado (máximo 128 MiB) y el conjunto cifrado (máximo 230 MiB) sin adjuntos. Se cambia el secreto y se verifica el estado restored con denegación SQL 55000 en las seis tablas y reservas. El tiempo de copia incluye la lectura del archivo. No se vuelve a conceder ningún permiso.
- Maran comprueba el límite automático de origen de 256 MiB mediante checkAutomaticSource. Se respalda con pg_dump custom gzip:6, se cifra y verifica el componente de base con las funciones existentes de maran-offsite/crypto.mjs y sólo entonces se ejecuta pg_restore. La clave es aleatoria y efímera. No se invoca el publicador, no se conecta almacenamiento externo ni se extrae una cápsula de credenciales. Tope del componente 48 MiB, archivos 16, cápsula 2 y total 64. Archivos y cápsula quedan sin evaluar. La suma de máximos individuales no es un presupuesto disponible. Se mantiene separado el exportador SQL de datos de Maran, cubierto por la regresión pequeña de 2A. Materializar en memoria el JSON descomprimido anual es otro problema.
- Los tiempos de restauración excluyen la comparación posterior, que tiene su propia medición. El espacio de trabajo debe contemplar origen, destino, archivos cifrados, volcado y WAL además de temporales. No confundir temp_bytes con ese espacio.
- El cálculo a tres y cinco años repite el tamaño anual de estructuras, fija el resto de la base para la estimación física y extrapola el incremento del día 1 al 365 para los archivos. Incluye el cambio de población sintética en los volcados. No supone una política de retención, una tasa de compresión constante garantizada ni un tiempo de recuperación contratado.
