# Resultados de Executive 2C.2 · laboratorio

**Piloto bloqueado.** El proceso hijo reduce las pausas máximas del proceso operativo. Persisten aumentos superiores al objetivo del 5% para el p95. La variante aislada es experimental. No se instaló un servicio ni se modificó el recuperador.

Se ejecutaron los perfiles en serie en PostgreSQL 17.12 y Node 24.22.3, con 4 CPU de cuota y 16 GiB de límite para el entorno. Cada perfil tiene dos bases sintéticas de igual población. En cada base se guardaron 28 fotografías completas de 400 fechas, una fría, tres sin carga y 24 con carga. Coincidieron los 84 pares, salvo el instante real de base excluido expresamente. Se validaron 33.600 fechas emparejadas. No se observaron intentos duplicados, cortes perdidos ni diferencias en las tablas de control verificadas durante las tandas.

## Pausas y tiempos

Las pausas son los retrasos por encima de un temporizador de 5 ms. Control y carga usan la misma variante y población. Los tiempos son milisegundos. La columna de ciclos cuenta operaciones de cada tipo. La duración de tick incluye la transacción y el diario.

| Hab. | Variante | Ciclos control | Ciclos carga | Pausa máx. control | Pausa máx. carga | Tick p50 carga | Tick p95 carga | Tick máx. carga |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 24 | inline | 183 | 79 | 15.56 | 159.76 | 176.03 | 266.63 | 300.3 |
| 24 | isolated | 178 | 160 | 13.56 | 39.62 | 181.01 | 377.04 | 407.38 |
| 72 | inline | 219 | 87 | 26.56 | 182.85 | 341.39 | 440.58 | 443.04 |
| 72 | isolated | 240 | 201 | 50.12 | 37.45 | 325.3 | 426.99 | 515.67 |
| 150 | inline | 259 | 86 | 51.01 | 354.69 | 611.29 | 714.27 | 731.5 |
| 150 | isolated | 255 | 237 | 53.21 | 55.36 | 672.88 | 826.95 | 852.37 |

## Operaciones del PMS

P95 en ms. Las diferencias y la proporción de rondas con incremento ≥5% corresponden a la variante aislada contra su control. No comparar únicamente los dos valores bajo carga. Los controles también varían.

| Hab. | Operación | Control compartido | Carga compartida | Control aislado | Carga aislada | Δ ms | Δ % | Rondas ≥5% |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 24 | planning | 15.25 | 84.68 | 15.01 | 19.9 | 4.89 | 32.61 | 5/6 |
| 24 | availability | 2.41 | 3.43 | 5.78 | 6.43 | 0.65 | 11.21 | 5/6 |
| 24 | lookup | 3.98 | 16.59 | 4.8 | 5.07 | 0.27 | 5.64 | 3/6 |
| 24 | create | 8.26 | 66.72 | 6.63 | 9.05 | 2.42 | 36.5 | 6/6 |
| 24 | modify | 8.34 | 56.15 | 6.07 | 9.36 | 3.29 | 54.29 | 6/6 |
| 24 | cashRead | 2.09 | 3.6 | 1.69 | 2.29 | 0.6 | 35.28 | 6/6 |
| 24 | cashWrite | 1.17 | 1.61 | 0.93 | 1.96 | 1.04 | 112.1 | 6/6 |
| 72 | planning | 30.38 | 208.37 | 27.27 | 34.49 | 7.23 | 26.5 | 5/6 |
| 72 | availability | 5.82 | 6.91 | 4.94 | 6.33 | 1.39 | 28.1 | 5/6 |
| 72 | lookup | 4.89 | 12.18 | 3.17 | 7.9 | 4.73 | 149.01 | 6/6 |
| 72 | create | 6.92 | 166.53 | 5.6 | 7.76 | 2.15 | 38.43 | 5/6 |
| 72 | modify | 7.39 | 164.87 | 5.91 | 7.29 | 1.38 | 23.33 | 4/6 |
| 72 | cashRead | 1.95 | 3.55 | 1.74 | 2.07 | 0.33 | 18.7 | 4/6 |
| 72 | cashWrite | 0.97 | 1.74 | 0.81 | 1.03 | 0.22 | 26.61 | 5/6 |
| 150 | planning | 52.58 | 412.26 | 58.99 | 71.68 | 12.69 | 21.51 | 6/6 |
| 150 | availability | 5.42 | 7.19 | 6.51 | 7.4 | 0.89 | 13.64 | 3/6 |
| 150 | lookup | 3.18 | 69.99 | 5.01 | 6.36 | 1.35 | 26.89 | 6/6 |
| 150 | create | 8.4 | 94.62 | 8.47 | 10.22 | 1.75 | 20.62 | 5/6 |
| 150 | modify | 5.63 | 75.26 | 8.19 | 8.15 | -0.04 | -0.53 | 4/6 |
| 150 | cashRead | 1.82 | 3.67 | 2.01 | 2.56 | 0.56 | 27.73 | 5/6 |
| 150 | cashWrite | 0.82 | 2.49 | 0.98 | 1.63 | 0.65 | 65.76 | 5/6 |

## Trabajo de captura aislado

Medianas de las 24 capturas con carga por perfil. boardSql es una suma de tiempos de cliente que se superponen y forman parte de Revenue. La CPU es del hijo. No sumar componentes como si fueran independientes.

| Hab. | Total ms | CPU ms | Revenue ms | boardSql ms | Lecturas extra ms | Construcción ms | Conciliación ms | Codificar y enviar ms | Espera de guardado ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 24 | 181.01 | 154.87 | 82.71 | 15.57 | 4.3 | 13.46 | 3.53 | 3.97 | 21.04 |
| 72 | 325.3 | 315.38 | 172.32 | 36.72 | 7.58 | 35.57 | 5.04 | 6.42 | 43.16 |
| 150 | 672.88 | 639.09 | 399.34 | 61.03 | 14.53 | 89.34 | 10.86 | 10.94 | 75.2 |

En server/revenue/metrics.ts, computeRevenueBoard recorre las reservas del horizonte para cada fecha y resuelve la asignación antes de filtrar las estadías aplicables. Es un candidato para perfilar más a fondo. Los intervalos observados no permiten atribuir el coste a una línea específica. El aislamiento desplaza trabajo fuera del hilo operativo y mantiene la competencia por CPU, PostgreSQL y memoria. No se cambió el cálculo de Revenue.

## Recursos del proceso hijo

Memoria en MiB. El RSS al inicio del hijo incluye la importación del pool. El máximo acumulado incluye la inicialización del trabajador y sus capturas. Las columnas Δ indican medianas del incremento máximo muestreado dentro de cada tick. No incluyen el preparador, los respaldos ni la memoria del servidor de base de datos.

| Hab. | Arranque ms | RSS inicial | Tick frío ms | RSS tras pico frío | Δ RSS sin carga | Δ RSS con carga | Δ heap con carga | RSS máx. acumulado |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 24 | 870.84 | 188.38 | 416.59 | 225.54 | 5.72 | 1.92 | 21.39 | 358.14 |
| 72 | 921.01 | 180.14 | 491.07 | 219.8 | 7.13 | 0.26 | 11.52 | 365.25 |
| 150 | 1047.95 | 189.51 | 1009.76 | 263.59 | 12.91 | 2.0 | 29.74 | 368.37 |

## Alcance de la evidencia

El protocolo y los comandos están en PERFORMANCE.md. Los registros y el JSON de la entrega conservan distribuciones y las cifras sin redondear. El evaluador devuelve 2 si queda algún incremento agregado fuera del umbral o una pausa máxima sin reducción. El resultado no justifica contratar recursos. Las ráfagas de cuatro capturas, la carga secuencial y los datos sintéticos limitan la extrapolación.

Se conserva la integración de recuperación como pendiente separado. El destino restaurado de Xenia debe seguir aislado hasta ejecutar la restricción de 2C.1. Esta entrega no habilita la activación de capturas reales.

## Verificación y límites

Pasaron las 62 comprobaciones de regresión, el recorrido corto de volumen de 24 habitaciones, los tres ensayos comparativos y ambas comprobaciones de tipos. El evaluador de rendimiento devolvió 2. Al repetir el cálculo sobre los mismos registros el informe JSON resultó idéntico. No se repitieron los tres años sintéticos de 2B ni PostgreSQL 18.

Durante la preparación del ensayo la validación del PMS rechazó una reserva sin tarifa nocturna suficiente y falló la consulta de Caja por faltar la estructura sales_control_archive en el esquema común aislado. Se corrigieron la cotización sintética y la preparación del banco con SALES_ARCHIVE_SCHEMA_SQL existente. TypeScript detectó el mensaje de cierre null del canal IPC, sustituido por una orden de cierre tipada. Los registros iniciales quedan identificados como initial, setup24 e initial-types. Tras la medición se normalizó el formato de los archivos nuevos de rendimiento comprobando igualdad de su árbol sintáctico.

Recomendación para una próxima autorización independiente en laboratorio. Descomponer el tramo de Revenue por función y separar CPU del servidor de base, espera del cliente y trabajo de Node durante capturas individuales espaciadas. Repetir los pares contra controles sin captura antes de considerar cambios en módulos compartidos. Mantener el objetivo del 5% y no trasladar el proceso hijo al PMS publicado.
