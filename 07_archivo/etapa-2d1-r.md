# Executive 2D.1-R · Compatibilidad del adaptador

Base exacta `e8b8ceecd3e0ba7cce73ba4b45abcaa7bfe50a58`. Sólo laboratorio sintético.
Las evidencias originales permanecen en la rama 2D.1, commit `3783dc2c3202973690ae6c8f5e5b5326f5998f3d`.

## Contrato de entrada

La extracción nueva genera `hotel-input/2`. El DDL de historias descartables nuevas admite ambas versiones. Una historia creada con la restricción anterior sólo admite v1. No se entrega una migración de instalaciones existentes. El lector anterior rechaza v2. Para reproducir v1 se respeta el booleano original, incluso si estaba equivocado. El texto descartado es irrecuperable. No se corrigen ni reemplazan observaciones previas.

* La presencia de motivo sigue la semántica de `String.trim()` del motor. PostgreSQL recibe como parámetro el conjunto de caracteres que debe recortar y sólo transmite el booleano. La prueba confronta ese conjunto con los blancos reconocidos por Node en el plano básico Unicode, incluye nulo y vacío, y verifica caracteres visualmente ambiguos que deben seguir contando.
* Se revisan las dos proyecciones JSON. Sólo pasan campos escalares permitidos. Un valor SQL NULL o JSON null se observa como ausente en ambas versiones, igual que en el motor. Una forma incompatible se guarda como null con el marcador correspondiente en verdadero. Se descarta el contenido de esa proyección, sin conservar texto libre ni recomponer listas parciales.
* `invalidPriceShape` describe estructura. Una lista con fechas de formato civil y centavos enteros seguros sigue intacta en los campos económicos, aunque tenga descuentos excesivos, importes negativos, fechas duplicadas, totales inconsistentes o longitud incorrecta. El motor original conserva la decisión sobre validez económica. En nightly_v1, una forma inválida queda sin valoración. En legacy, el motor sigue usando total, motivo y reglas de grupo independientemente del JSON. El cero no se infiere de un dato ausente.
* `invalidAssignmentShape` marca un historial que no puede representarse con los campos y tipos previstos. La captura queda preservada. El cálculo completo de ese corte se rechaza antes de hidratar, incluso si alguna variante mal formada fuera tolerada incidentalmente por el motor. Evita inventar continuidad con la habitación actual. No se infieren fechas ni se validan reglas nuevas de solapamiento. El trabajador devuelve error y no inserta indicadores. Una eventual rectificación de datos requiere autorización independiente.
* Los importes, asignaciones y denominadores se calculan con el mismo motor de la base. El identificador de algoritmo no cambia. La nueva versión identifica la semántica de extracción.

## Reproducción

Usar una copia aislada con dependencias del proyecto, Linux, usuario sin privilegios, Node 24 y PG_BIN apuntando a PostgreSQL 17 con pg_dump y pg_restore. La configuración adicional tsconfig.executive-lab.json del paquete se coloca en la raíz de la copia.

```bash
set -e
lab_exec() {
  env -i PATH="$PG_BIN:$PATH" HOME=/tmp NODE_ENV=test XENIA_PG_BIN="$PG_BIN" "$@"
}
lab_exec node script/build-xenia-pms.mjs --schema-only
lab_exec env EXECUTIVE_D1_TEST=1 D1_FUNCTIONAL=1 node --import tsx --test --test-reporter=spec server/executive/d1.test.ts
lab_exec node --import tsx --test --test-concurrency=1 server/executive/{capture,base,recovery-access}.test.ts server/xenia-pms/{core-model-upgrade,commercial-followup,recovery}.test.ts
lab_exec npm run check
lab_exec node_modules/.bin/tsc -p tsconfig.executive-lab.json
```

El modo D1_FUNCTIONAL incluye la matriz de compatibilidad al terminar la restauración. Se compara el objeto completo de Revenue y de la lectura 2A por hotel, fecha, categoría, clasificación, moneda y procedencia. Además se contrastan valores esperados independientes en casos individuales y un día mixto. El registro funcional no es una corrida de rendimiento y no se debe pasar al evaluador de latencia de 2D.1. No se acredita una restauración anual ni la prioridad operativa del PMS.

## Ejecución local

PostgreSQL 17.12, Node 24.22.3. Pasaron las 62 regresiones, las dos comprobaciones TypeScript y la suite funcional. Hubo cuatro comparaciones completas de 400 fechas, una por perfil de 66, 150 y 300 habitaciones y otra en el de 66 con 52 casos individuales (31 de motivos) y una fecha mixta. Esta última tuvo cuatro noches vendidas, dos valoradas estimadas, una cortesía incluida, dos faltantes, 65 disponibles, ingreso 120, ADR 60, RevPAR 1,85 y ocupación 6,15 %. El historial de habitación inválido se preservó con marcador y cero resultados calculados. La prueba de v1 usa una entrada sintética con la forma previa. La restauración reducida se ejecutó antes de la matriz adicional.
