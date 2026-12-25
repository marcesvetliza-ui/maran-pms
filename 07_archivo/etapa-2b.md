# Xenia Executive · Resultados de 2B

**Detener antes de un piloto.** Los tres perfiles completaron el ensayo de volumen. Hay diferencias de privilegios al restaurar Xenia y el impacto sobre latencia requiere corrección o aislamiento y nueva medición. Toda la historia es sintética. Las dos instalaciones Xenia son ficticias. El perfil pequeño utiliza el esquema común en modo Maran.

La base funcional fue `392b8d12288e34096e7c888acd66f53d663d2766`. El protocolo, las consultas, los límites, los supuestos y los comandos están en VOLUME.md. Las unidades de espacio son MiB binarios salvo indicación contraria. Las cifras redondeadas a cero deben consultarse en bytes en report.json.

## Crecimiento y recuperación


| Hab. | Día | Reservas | Base | Executive | Índices | TOAST | JSON texto | JSONB almacenado | WAL intervalo | Dump | Cifrado | Destino | Copia s | Restauración s | Comprobación s | ACL coinciden |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 24 | 1 | 314 | 13.97 | 0.3 | 0.12 | 0.12 | 0.65 | 0.05 | 0.12 | 0.36 | 0.36 | 13.88 | 0.19 | 1.23 | 0.11 | Sí |
| 24 | 30 | 419 | 15.67 | 1.83 | 0.12 | 1.66 | 19.56 | 1.5 | 1.89 | 0.87 | 0.87 | 15.43 | 0.42 | 2.32 | 0.8 | Sí |
| 24 | 90 | 596 | 19.05 | 5.03 | 0.12 | 4.79 | 58.07 | 4.49 | 3.6 | 1.88 | 1.88 | 18.91 | 0.86 | 3.61 | 2.34 | Sí |
| 24 | 180 | 856 | 23.83 | 9.62 | 0.15 | 9.33 | 115.11 | 8.85 | 5.14 | 3.38 | 3.38 | 23.51 | 1.09 | 5.39 | 4.74 | Sí |
| 24 | 365 | 1449 | 33.88 | 19.52 | 0.22 | 19.12 | 232.26 | 18.17 | 12.3 | 6.52 | 6.52 | 34.04 | 4.48 | 14.52 | 12.46 | Sí |
| 72 | 1 | 938 | 15.47 | 0.38 | 0.12 | 0.21 | 1.36 | 0.13 | 0.21 | 0.54 | 0.72 | 15.41 | 0.32 | 0.9 | 0.39 | No |
| 72 | 30 | 1230 | 19.61 | 4.28 | 0.12 | 4.11 | 40.52 | 3.87 | 4.46 | 1.66 | 2.22 | 19.83 | 1.03 | 2.7 | 1.76 | No |
| 72 | 90 | 1760 | 28.01 | 12.21 | 0.12 | 11.97 | 120.98 | 11.41 | 8.77 | 3.95 | 5.27 | 27.76 | 2.4 | 8.66 | 4.81 | No |
| 72 | 180 | 2527 | 39.95 | 23.84 | 0.15 | 23.55 | 241.15 | 22.54 | 14.35 | 7.33 | 9.78 | 40.02 | 5.85 | 18.06 | 11.26 | No |
| 72 | 365 | 4364 | 65.97 | 48.66 | 0.23 | 48.24 | 492.43 | 46.24 | 27.91 | 14.51 | 19.35 | 66.0 | 6.8 | 21.46 | 16.24 | No |
| 150 | 1 | 1966 | 16.54 | 0.48 | 0.12 | 0.31 | 2.26 | 0.23 | 0.34 | 0.66 | 0.89 | 16.4 | 0.34 | 0.72 | 0.35 | No |
| 150 | 30 | 2542 | 23.94 | 7.48 | 0.12 | 7.3 | 67.44 | 6.96 | 7.88 | 2.59 | 3.46 | 23.92 | 1.59 | 3.69 | 2.53 | No |
| 150 | 90 | 3667 | 39.34 | 22.11 | 0.12 | 21.87 | 202.94 | 20.99 | 16.66 | 6.58 | 8.77 | 39.04 | 3.63 | 14.12 | 16.13 | No |
| 150 | 180 | 5272 | 62.17 | 44.16 | 0.15 | 43.88 | 404.62 | 42.16 | 24.27 | 12.5 | 16.66 | 62.34 | 4.89 | 20.57 | 17.44 | No |
| 150 | 365 | 9065 | 109.91 | 89.67 | 0.23 | 89.26 | 824.21 | 85.83 | 53.07 | 24.89 | 33.19 | 110.12 | 8.91 | 31.1 | 27.23 | No |

Cada corte se comparó tras una restauración independiente. Coincidieron las 15 tablas verificadas por destino, incluidas fotografías, intentos, configuración, revocación de consulta y acceso técnico. Destinos inicialmente vacíos, sin activación. La identidad de origen no da continuidad a un destino. Las comprobaciones de estructura física siguen pasando incluso con la diferencia de privilegios.

En Xenia, backupOnline y restoreRecovery omiten ACL. El rol de laboratorio pierde SELECT sobre executive_photos y PUBLIC recibe EXECUTE por defecto sobre executive_record, función SECURITY DEFINER. La comprobación de sesión y origen dentro de la función y el bloqueo de escritura se mantienen. El resultado no demuestra escrituras no autorizadas. Antes de activar se requiere una política de restauración explícita, denegación inicial y verificación efectiva que respete revocaciones. No se cambió el recuperador.

En Maran se preservaron los tres privilegios comprobados en el mismo clúster, con rol existente. La medida de cifrado cubre sólo el componente de base. No acredita cápsula, adjuntos, publicación externa ni recuperación en un clúster sin roles. En Xenia el archivo completo del ensayo carece de adjuntos reales.


## Recursos y captura · 365 jornadas


| Hab. | p50 ms | p95 ms | p99 ms | máx. ms | CPU Node p50 ms | Consultas p50 | RSS p50 | RSS máximo acumulado | Conexiones observadas máx. | Espera Lock muestras | Deadlocks | Temp bytes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 24 | 200.363 | 408.033 | 652.812 | 1730.601 | 139.564 | 80 | 701.98 | 1019.94 | 3 | 0 | 0 | 0 |
| 72 | 400.066 | 706.97 | 993.8 | 1355.858 | 307.538 | 100 | 549.86 | 867.54 | 3 | 0 | 0 | 0 |
| 150 | 690.38 | 1078.434 | 1332.349 | 1582.11 | 594.508 | 100 | 518.01 | 809.69 | 3 | 0 | 0 | 0 |

El RSS máximo incluye todas las fases del proceso de prueba. El total de temporales de PostgreSQL no representa los archivos externos de recuperación. Una cota inferior del espacio adicional al recuperar es la suma de destino, cifrado y volcado. Prever también registros WAL y margen de trabajo. En Maran el ensayo conserva además una segunda copia local del volcado para verificar el cifrado.

## Consultas históricas · mediana de tres lecturas en ms al año


| Hab. | Foto | Dos cortes | Fecha en 365 cortes | Categoría en 365 cortes | 30 días | 90 días | 365 días |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 24 | 32.12 | 3.98 | 287.76 | 290.32 | 5.32 | 5.18 | 9.52 |
| 72 | 24.87 | 3.8 | 359.17 | 360.75 | 5.43 | 7.1 | 8.84 |
| 150 | 34.11 | 6.55 | 741.88 | 718.43 | 9.36 | 13.07 | 19.31 |

Para una fecha o una categoría hay que acceder a muchos documentos JSONB grandes. Antes de un tablero conviene medir una proyección de lectura acotada por fecha y categoría, conservando el documento original como evidencia. Ningún cambio de modelo se incluyó en esta entrega.

## Comparaciones de latencia por operación

Medianas superiores por tanda en milisegundos. Las diferencias se calculan por par antes de resumir. Un valor relativo grande con base diminuta puede significar microsegundos. Los máximos son observaciones individuales. Los ciclos secuenciales no estiman una cola de usuarios concurrentes.

| Hab. | Fase | Operación | Referencia p95 | Fase p95 | Δ ms | Δ % | Pares ≥5% | Máx. fase |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 24 | off | planning | 1.309 | 0.784 | -0.525 | -40.107 | 0/3 | 2.445 |
| 24 | off | availability | 1.311 | 0.676 | -0.431 | -30.567 | 0/3 | 9.613 |
| 24 | off | lookup | 1.479 | 0.468 | -0.969 | -55.562 | 0/3 | 1.112 |
| 24 | off | create | 0.628 | 0.422 | -0.206 | -32.803 | 1/3 | 3.115 |
| 24 | off | modify | 0.692 | 0.487 | -0.175 | -23.458 | 0/3 | 2.891 |
| 24 | off | cashRead | 0.681 | 0.47 | -0.134 | -19.677 | 0/3 | 1.782 |
| 24 | off | cashWrite | 0.578 | 0.341 | -0.36 | -62.284 | 1/3 | 1.043 |
| 24 | capture | planning | 0.802 | 10.967 | 10.165 | 1449.0 | 12/13 | 109.512 |
| 24 | capture | availability | 0.883 | 3.634 | 2.291 | 225.142 | 12/13 | 142.45 |
| 24 | capture | lookup | 1.031 | 2.521 | 1.651 | 262.349 | 11/13 | 97.435 |
| 24 | capture | create | 0.371 | 1.24 | 0.651 | 175.09 | 13/13 | 46.911 |
| 24 | capture | modify | 0.35 | 1.035 | 0.589 | 179.2 | 12/13 | 18.349 |
| 24 | capture | cashRead | 0.502 | 1.54 | 1.106 | 198.464 | 12/13 | 25.169 |
| 24 | capture | cashWrite | 0.384 | 1.638 | 1.193 | 268.09 | 13/13 | 11.399 |
| 24 | history | planning | 0.723 | 0.795 | 0.21 | 35.897 | 3/5 | 7.83 |
| 24 | history | availability | 0.734 | 1.102 | 0.326 | 50.136 | 3/5 | 35.201 |
| 24 | history | lookup | 0.516 | 0.69 | 0.127 | 38.253 | 3/5 | 7.366 |
| 24 | history | create | 0.315 | 0.513 | 0.154 | 48.889 | 4/5 | 4.853 |
| 24 | history | modify | 0.326 | 0.588 | 0.075 | 41.436 | 3/5 | 7.635 |
| 24 | history | cashRead | 0.378 | 0.789 | 0.172 | 35.577 | 4/5 | 7.111 |
| 24 | history | cashWrite | 0.368 | 0.58 | 0.09 | 52.326 | 4/5 | 4.984 |
| 72 | off | planning | 1.373 | 1.002 | -0.366 | -27.021 | 0/3 | 4.554 |
| 72 | off | availability | 1.227 | 1.195 | -0.203 | -16.917 | 0/3 | 12.324 |
| 72 | off | lookup | 0.944 | 0.666 | -0.193 | -21.791 | 0/3 | 3.248 |
| 72 | off | create | 0.523 | 0.391 | -0.132 | -25.239 | 0/3 | 0.947 |
| 72 | off | modify | 0.675 | 0.338 | -0.369 | -54.667 | 0/3 | 3.847 |
| 72 | off | cashRead | 0.863 | 0.691 | -0.162 | -18.43 | 0/3 | 1.482 |
| 72 | off | cashWrite | 0.56 | 0.437 | -0.232 | -30.729 | 0/3 | 1.591 |
| 72 | capture | planning | 1.961 | 8.882 | 5.805 | 268.873 | 12/13 | 92.257 |
| 72 | capture | availability | 1.852 | 4.729 | 2.101 | 106.101 | 12/13 | 64.835 |
| 72 | capture | lookup | 0.678 | 1.787 | 0.879 | 66.24 | 11/13 | 90.278 |
| 72 | capture | create | 0.502 | 1.454 | 0.462 | 134.48 | 10/13 | 246.108 |
| 72 | capture | modify | 0.617 | 1.086 | 0.305 | 23.308 | 8/13 | 11.362 |
| 72 | capture | cashRead | 0.886 | 1.619 | 0.647 | 79.161 | 10/13 | 273.866 |
| 72 | capture | cashWrite | 0.58 | 3.284 | 2.253 | 142.711 | 10/13 | 288.351 |
| 72 | history | planning | 1.961 | 3.851 | 1.204 | 39.815 | 5/5 | 17.88 |
| 72 | history | availability | 1.852 | 2.699 | 0.525 | 44.266 | 3/5 | 30.426 |
| 72 | history | lookup | 0.531 | 2.564 | 1.412 | 265.913 | 4/5 | 29.103 |
| 72 | history | create | 0.448 | 2.078 | 1.562 | 351.011 | 5/5 | 28.202 |
| 72 | history | modify | 0.617 | 1.833 | 1.216 | 197.083 | 4/5 | 10.929 |
| 72 | history | cashRead | 0.886 | 2.43 | 1.183 | 174.266 | 5/5 | 21.349 |
| 72 | history | cashWrite | 0.56 | 2.32 | 1.148 | 190.066 | 5/5 | 58.75 |
| 150 | off | planning | 1.977 | 1.385 | -0.592 | -29.944 | 0/3 | 3.607 |
| 150 | off | availability | 2.33 | 1.751 | -0.694 | -32.922 | 0/3 | 11.326 |
| 150 | off | lookup | 0.961 | 0.659 | -0.167 | -20.218 | 0/3 | 3.043 |
| 150 | off | create | 0.598 | 0.352 | -0.261 | -43.645 | 0/3 | 0.878 |
| 150 | off | modify | 0.599 | 0.365 | -0.238 | -39.469 | 1/3 | 6.366 |
| 150 | off | cashRead | 1.495 | 1.161 | -0.477 | -31.906 | 1/3 | 4.768 |
| 150 | off | cashWrite | 0.557 | 0.577 | 0.058 | 11.175 | 2/3 | 4.556 |
| 150 | capture | planning | 2.035 | 28.664 | 26.629 | 1050.965 | 12/13 | 464.931 |
| 150 | capture | availability | 3.174 | 5.607 | 2.433 | 76.654 | 13/13 | 442.496 |
| 150 | capture | lookup | 0.857 | 2.689 | 1.191 | 147.958 | 13/13 | 356.879 |
| 150 | capture | create | 0.439 | 1.033 | 0.663 | 173.576 | 11/13 | 575.323 |
| 150 | capture | modify | 0.359 | 0.762 | 0.457 | 149.836 | 11/13 | 10.711 |
| 150 | capture | cashRead | 1.328 | 2.529 | 0.869 | 58.703 | 10/13 | 470.224 |
| 150 | capture | cashWrite | 0.486 | 1.134 | 0.57 | 119.804 | 12/13 | 340.337 |
| 150 | history | planning | 1.725 | 2.296 | 0.559 | 34.106 | 4/5 | 42.986 |
| 150 | history | availability | 3.174 | 3.543 | 0.369 | 11.626 | 3/5 | 99.886 |
| 150 | history | lookup | 1.034 | 1.527 | 0.226 | 47.083 | 3/5 | 34.363 |
| 150 | history | create | 0.386 | 0.597 | 0.146 | 32.558 | 5/5 | 9.328 |
| 150 | history | modify | 0.389 | 0.602 | 0.105 | 34.426 | 4/5 | 18.712 |
| 150 | history | cashRead | 1.304 | 1.666 | 0.419 | 36.364 | 5/5 | 37.218 |
| 150 | history | cashWrite | 0.438 | 0.887 | 0.256 | 63.112 | 5/5 | 8.034 |

## Repetición individual · 150 habitaciones


| Fase | Demora mediana del temporizador ms | Máximo ms | planning | availability | lookup | create | modify | cashRead | cashWrite |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| baseline | 0.99 | 9.2 | 1.115 | 1.562 | 0.451 | 0.324 | 0.292 | 0.936 | 0.315 |
| capture | 275.98 | 315.25 | 2.2 | 6.678 | 0.72 | 0.838 | 0.563 | 1.297 | 0.802 |

Las columnas de operaciones son medianas superiores de p95. En diez pares de control y captura, el temporizador mide la mayor demora por ronda por encima de los 5 ms programados. La pausa refleja el proceso compartido de laboratorio. No permite atribuirla íntegramente a una función ni predecir el efecto en una instalación real.

## Presupuesto hipotético


| Hab. | Años | Executive | Base con PMS fijo | Dump lineal | Cifrado lineal | 7 copias GiB | 30 copias GiB | CPU Node s acumulados | Restauración lineal s |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 24 | 1 | 19.52 | 33.88 | 6.52 | 6.52 | 0.04 | 0.19 | 50.9 | 14.5 |
| 24 | 3 | 58.57 | 72.93 | 18.87 | 18.87 | 0.13 | 0.55 | 152.8 | 42.0 |
| 24 | 5 | 97.62 | 111.98 | 31.21 | 31.21 | 0.21 | 0.91 | 254.7 | 69.5 |
| 72 | 1 | 48.66 | 65.97 | 14.51 | 19.35 | 0.13 | 0.57 | 112.3 | 21.5 |
| 72 | 3 | 145.97 | 163.29 | 42.54 | 56.72 | 0.39 | 1.66 | 336.8 | 62.9 |
| 72 | 5 | 243.28 | 260.6 | 70.57 | 94.09 | 0.64 | 2.76 | 561.3 | 104.3 |
| 150 | 1 | 89.67 | 109.91 | 24.89 | 33.19 | 0.23 | 0.97 | 217.0 | 31.1 |
| 150 | 3 | 269.02 | 289.25 | 73.49 | 97.98 | 0.67 | 2.87 | 651.0 | 91.8 |
| 150 | 5 | 448.36 | 468.59 | 122.08 | 162.77 | 1.11 | 4.77 | 1085.0 | 152.5 |

El año es medido salvo la CPU acumulada y las copias retenidas. A tres y cinco años son escenarios aritméticos. La duración se escala por tamaño del dump, sin modelar costes fijos, red ni saturación. Siete y treinta copias completas del mismo tamaño ilustran alternativas de espacio, sin definir retención. Para presupuestar por mes, multiplicar GiB activos y GiB de copias por sus respectivas tarifas y añadir cómputo, transferencia y operaciones si se cobran. Faltan esas tarifas y el volumen real del PMS. No hay fundamento para contratar recursos ni prometer un RTO.

En Maran comparar toda la base de origen con 256 MiB y el componente cifrado con 48 MiB, reservando margen dentro de 64 MiB para el conjunto. En Xenia comparar el dump con 128 MiB y el conjunto con 230 MiB. Los valores de otra arquitectura no se trasladan automáticamente. No aumentar límites ni excluir tablas para obtener un resultado favorable.
