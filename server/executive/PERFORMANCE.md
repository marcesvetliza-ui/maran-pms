# Executive 2C.2 · Protocolo de rendimiento en laboratorio

Revisión funcional de referencia `8efdbb370a5c050c36d4583d29e27cce137b2ea1`. Ensayo optativo sin rutas nuevas, cron, integración al arranque, publicación ni proveedor externo. No modifica el recuperador, el esquema del PMS ni las reglas de Revenue. El único cambio en la ruta de captura es un observador opcional del tiempo de conciliación. La operación sigue usando tick, computeRevenueBoard y la misma transacción de 2A.

## Hipótesis y diseño

La construcción de Revenue y del documento puede ocupar el hilo de JavaScript que atiende operaciones. La alternativa ensayada mantiene un proceso hijo Node durante toda la prueba de un perfil. Recibe un pedido por vez mediante IPC y devuelve medidas agregadas. No transfiere la fotografía. El hijo reutiliza su pool local y se cierra al terminar. No existe un supervisor de producción. No cambiar el despliegue a partir de este ensayo.

- Laboratorio local con socket Unix y clúster descartable por tamaño. Se usan 24 habitaciones y cuatro categorías en esquema común, 72 y ocho y 150 y doce en Xenia custom. No se usan instalaciones de demostración ni datos de hoteles. El preparador utiliza el mismo generador de 2B, extraído a volume.fixture.ts. Se agrega el DDL oficial de salesArchive para Caja en el esquema común.
- Dos bases por perfil. La primera comparte el proceso de Node para las operaciones y la captura. La otra usa el mismo proceso operativo y el hijo sólo para capturar. Comparten servidor PostgreSQL y máquina, con OID, permisos de origen e identidades de runtime propios. Los identificadores comerciales, parámetros y semilla son iguales intencionalmente. Ningún proceso consulta la base de la otra variante para calcular resultados.
- Cada captura usa el trabajador de 2A. Se comprueba la ausencia de privilegios directos de escritura sobre tablas públicas y se verifica el usuario e aislamiento REPEATABLE READ en el cliente fijado. El banco de prueba enruta únicamente las llamadas operativas de DatabaseStorage al pool del preparador mediante AsyncLocalStorage y un proxy temporal de connect. Verifica el usuario y la base en la transacción de operaciones. No se modifica server/db.ts. El hijo sólo recibe la conexión privada del trabajador, variables mínimas y una configuración sintética sin secretos de aplicación.
- Una captura fría, tres adicionales sin carga y 24 con carga por variante. Cada fotografía contiene 400 fechas. El reloj civil es sintético. Los tiempos usan reloj monotónico. Los dos recorridos guardan documentos completos. Se compara texto JSONB canónico, quitando únicamente databaseObserved, el instante real observado en cada base. Se verifican cortes, intentos, unicidad y correspondencia con la fotografía. El resultado incluye monedas, categorías, procedencias, clasificación, capacidad, importes y faltantes de 2A. No demuestra exactitud independiente de las reglas originales.
- Seis rondas con orden alternado de variantes y de control/carga. Se aplican las altas y cambios acumulados al inicio de cada ronda y se mantienen fijos para la tanda de cuatro cortes. Cada control tiene una ventana de 4 × 180, 350 o 620 ms según escala. Al capturar, se ejecutan cuatro jornadas seguidas para obtener más observaciones. Es una prueba de estrés, no la frecuencia diaria real. El último ciclo de operaciones termina aunque la ventana haya cerrado. El total de muestras varía por duración y por velocidad de respuesta.
- En cada ciclo se llama a getPlanningData para un intervalo de 14 días entre extremos, checkOverbooking para una habitación, getReservation, createReservation y updateReservation, getCashMovements y createCashMovement. Cada medición incluye serializar la respuesta. La reserva de control tiene dos noches fuera del horizonte y se modifica su nota. El movimiento manual de prueba y las operaciones de reserva se revierten en una transacción del preparador. Las secuencias de PostgreSQL pueden avanzar aun con rollback. Se comparan resúmenes de 13 tablas al inicio y final de cada par. Los clústeres son efímeros. No se prueban interfaces HTTP, navegador, operaciones fiscales, cierres ni múltiples operadores concurrentes.
- Los dos controles tienen la estructura preparada y el trabajador inactivo. No son una medición de PMS ausente. El ensayo 2B cubre ausencia y apagado. La prueba no incluye copias ni recuperación anual. Se mantienen las restricciones y el aislamiento manual de 2C.1.

## Cómo interpretar los datos

- p50/p95/p99 por rango más próximo sobre todos los ciclos observados por perfil, variante y condición. Se conserva también el p95 por ronda para detectar dispersión. Los porcentajes se calculan contra el control propio de cada variante. El umbral exploratorio exige un aumento menor al 5% en cada operación aislada. Se informa el máximo retraso sobre un temporizador de 5 ms en cada ronda. Una reducción del máximo no asegura que todas las pausas sean inocuas.
- El reloj de captura mide tick. No incluye arranque del hijo ni su traslado por IPC. El coste frío se presenta aparte. board incluye la carga de datos de Revenue. boardSql acumula los intervalos cliente de las seis lecturas concurrentes de loadRangeData, que pueden superponerse. No restar ni sumar esa cifra al tiempo de board. detailSql incluye las cinco lecturas adicionales del adaptador. Los tiempos de SQL incluyen ida, espera, procesamiento y entrega al cliente. No miden CPU exclusiva del servidor PostgreSQL.
- build estima el tramo desde la última lectura del adaptador hasta la última conciliación, descontando el tiempo observado de las 400 conciliaciones. dispatch incluye la serialización JSON de pg y su envío síncrono. save es la espera restante hasta recibir la respuesta de executive_record. El commit, el diario, el control y las transiciones también forman parte de total. Los percentiles de componentes no son aditivos.
- Se muestrean RSS y heap al inicio, cada 10 ms y en puntos de fase. El RSS del hijo incluye Node, tsx, librerías, pool y cachés. La diferencia positiva respecto al inicio de cada tick puede subestimar picos y memoria reutilizada. El máximo acumulado del sistema operativo se informa aparte. No confundir memoria de proceso con memoria exclusiva de una función. El hijo no prepara datos ni ejecuta operaciones, respaldos o restauraciones. La CPU del proceso compartido con carga incluye las sondas. No sumar RSS de procesos para calcular memoria física exacta.
- Se ejecuta una escala por vez, sin ajuste de prioridad ni CPU reservada. Hay efectos de JIT, caché, GC y carga del host. Los intervalos pequeños amplifican diferencias relativas. Una sola serie por perfil y las muestras correlacionadas no permiten inferir un SLA ni un coste de producción. Los ciclos cerrados pueden subestimar colas reales.

## Reproducción aislada

Usar Node 24 con dependencias ya instaladas, PG_BIN apuntando a binarios locales PostgreSQL 17, directorio limpio y usuario sin privilegios. No pasar una URL de instalación. Ejecutar en la raíz de la copia descartable. Los registros usan el reporter spec de Node 24.

```bash
lab_exec() {
  env -i PATH="$PG_BIN:$PATH" HOME=/tmp NODE_ENV=test XENIA_PG_BIN="$PG_BIN" "$@"
}
logs=$(mktemp -d)
lab_exec node script/build-xenia-pms.mjs --schema-only
lab_exec node --import tsx --test --test-concurrency=1 server/executive/{capture,base,recovery-access}.test.ts server/xenia-pms/{core-model-upgrade,commercial-followup,recovery}.test.ts
lab_exec env EXECUTIVE_VOLUME=24 EXECUTIVE_SMOKE=1 node --import tsx --test server/executive/volume.test.ts
for n in 24 72 150; do
  lab_exec env EXECUTIVE_PERF="$n" node --max-old-space-size=2048 --import tsx --test server/executive/performance.test.ts >"$logs/perf$n.log" 2>&1 || exit 1
done
node server/executive/performance-report.mjs "$logs" >"$logs/report.json"
# Conservar el resultado del evaluador. Ejecutar aparte las comprobaciones de tipos.
npm run check
# Copiar tsconfig.executive-lab.json de la entrega a la raíz de la copia.
node_modules/.bin/tsc -p tsconfig.executive-lab.json
```

El evaluador exige series completas y devuelve código 2 ante un resultado adverso. Un error de ejecución invalida la medición. La opción EXECUTIVE_QUICK=1 sólo sirve para diagnóstico preliminar. No satisface el evaluador. Para revertir, dejar de ejecutar el ensayo y usar la revisión anterior en laboratorio. No hay configuración, datos o infraestructura persistentes que retirar.
