# Executive 2D.1 · Resultado del laboratorio

**Separación funcional demostrada en los escenarios ensayados. Prioridad operativa pendiente y piloto bloqueado.** El evaluador devolvió NO APTO, código 2. No se justifica todavía una contratación. Ver ORIGEN-2D1.md para el contrato, condiciones, instrucciones y alcance de las medidas.

Se usaron Node 24.22.3, PostgreSQL 17.12, dos clústeres locales, tres hoteles Xenia sintéticos y el mismo equipo Linux con cuota de cuatro CPU y 16 GiB. No se accedió a hoteles, Railway o GitHub. No se modificaron el núcleo ni los servicios. Se generaron únicamente las tablas y permisos de las bases descartables.

## Comprobaciones

- El proyecto y la configuración que incluye las pruebas pasaron TypeScript. Se ejecutaron las 62 regresiones anteriores, con preparación previa del CLI. Durante la preparación del ensayo nuevo hubo dos fallos de desarrollo. Faltaba lectura de executive_permissions para validar 1A y se esperaba el identificador t1 en lugar del código QA1 en la prueba de nombre de categoría. Se corrigieron el permiso de lectura del preparador y la expectativa. Se mantuvieron las comprobaciones. La corrida completa final pasó las aserciones funcionales.
- Se guardaron 90 cortes medidos al primer intento, 30 por tamaño. En total, contando los escenarios auxiliares, quedaron 37, 32 y 32 entradas históricas y 6, 5 y 5 resultados versionados. Se compararon exactamente cuatro cortes por hotel con el motor vigente, 12 pares de documentos y 4.800 fechas con sus desagregaciones. No se calcularon todos los cortes cronometrados. La igualdad de las salidas mantiene las limitaciones de la moneda y clasificación de 2A.
- Se confirmaron la captura con identificadores locales coincidentes, el rechazo de credenciales de otra base y del ámbito equivocado, las restricciones de columnas y la prohibición de escrituras operativas. Ninguna diferencia en las trece tablas controladas en las comparaciones de integridad. El cambio de nombre confirmado durante una extracción se vio recién en la siguiente. Se probaron tres hoteles con un coordinador y un máximo de dos procesos simultáneos, y un recorrido secuencial de duplicados. Un error inyectado tras la primera lectura del hotel de 150 dejó terminar las otras dos capturas. Sólo ese hotel necesitó segundo intento. El cálculo concurrente se completó incluso retirando LOGIN a los tres lectores operativos y comprobando ausencia de sesiones previas.
- Se comprobaron exclusión concurrente, caída del hijo antes y después de COMMIT, recuperación del intento interrumpido, rechazo de duplicados, tres intentos agotados sin inventar una entrada, origen congelado o restaurado, desactivación durante la extracción y conservación del resultado al recalcular con otra revisión. El fallo de extracción se inyectó lanzando una excepción, no mediante un corte de red externo. Cuando se retiró la autorización en destino, el trigger también bloqueó el cierre del diario. El intento quedó abierto hasta la recuperación tras reautorizar. Es una limitación para la supervisión futura.
- Se ejecutó pg_dump custom de la historia del hotel de 66 y pg_restore en una base inicialmente vacía del clúster histórico antes de la tanda de rendimiento. Coincidieron las filas completas de cuatro tablas y se comprobaron los tres triggers, permisos negativos, discrepancia de OID y existencia de los otros dos cortes. No hubo activación. Es una recuperación pequeña con los mismos roles de clúster. Falta una recuperación desde cero con roles nuevos, continuidad externa, descoordinación entre orígenes y volumen anual.

## Tiempos y recursos

Medianas en ms. Origen incluye apertura y cierre. Conexión va desde la entrega del cliente hasta después de COMMIT. Extracción está incluida en las dos anteriores. Preservación empieza una vez terminada la conexión de origen. Trabajo incluye los controles del destino. El cálculo es un proceso posterior separado. Para tiempos agregados se informa el rango más cercano.

| Habitaciones | Conexión | Origen p50 / p95 | Extracción | Preservación | Trabajo de captura | Cálculo posterior | Sólo motor |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 66 | 53,3 | 66,1 / 105,7 | 38,7 | 24,9 | 119,1 | 1.179 | 393 |
| 150 | 63,9 | 78,4 / 101,8 | 49,5 | 52,9 | 161,5 | 1.357 | 548 |
| 300 | 76,5 | 89,7 / 162,6 | 62,1 | 107,7 | 236,7 | 2.081 | 997 |

Treinta mediciones de captura y tres de cálculo posterior por perfil para esta tabla. El cálculo incluye carga de dependencias bajo tsx, lectura, reconstrucción temporal, cálculo, escritura y cierre. El tiempo de pared incluyendo arranque y salida del hijo fue de 443, 473 y 588 ms en captura y 1.518, 1.681 y 2.473 ms en cálculo. La arquitectura desacopla el trabajo. No se ha demostrado una reducción del consumo total.

| Habitaciones | CPU hijo captura / cálculo, ms con arranque | CPU PG origen / guardar / calcular, ms | RSS máx. hijo captura / cálculo, MiB |
| --- | ---: | ---: | ---: |
| 66 | 397 / 1.745 | 10 / 20 / 140 | 118 / 231 |
| 150 | 423 / 1.912 | 10 / 40 / 200 | 119 / 266 |
| 300 | 447 / 2.844 | 20 / 90 / 260 | 119 / 287 |

## Volumen

Medianas de registros y bytes en captura. Las dos últimas columnas son medias físicas de las columnas JSONB almacenadas, sin prorrateo de índices. Los bytes del protocolo local y los documentos no son magnitudes intercambiables.

| Hab. | Registros / reservas | Recibidos del PMS | Entrada JSON | Enviados al historial | Entrada física | Resultado físico |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 66 | 872 / 631 | 287.509 | 369.115 | 372.974 | 70.738 | 161.314 |
| 150 | 1.835 / 1.452 | 654.412 | 844.428 | 848.287 | 155.111 | 244.790 |
| 300 | 3.545 / 2.926 | 1.298.649 | 1.684.392 | 1.688.251 | 307.481 | 347.955 |

Las poblaciones se prepararon una vez y se desplazó el horizonte sin simular nuevas ventas diarias. Las reservas activas de la muestra pueden ser muy inferiores a las de un hotel con mayor anticipación. Compresión, ocupación, complejidad y reversiones pueden cambiar el tamaño. No utilizar estas cifras como garantía de capacidad.

## Prioridad operativa

| Hab. | Incumplimientos previos | Incumplimientos tardíos | Controles que varían al menos 5% en valor absoluto |
| --- | ---: | ---: | ---: |
| 66 | 10/14 | 11/14 | 25/28 |
| 150 | 12/14 | 9/14 | 22/28 |
| 300 | 3/14 | 6/14 | 22/28 |

Hubo 51 de 84 aumentos puntuales del p95 de al menos 5% y 69 controles variables. De los 84 intervalos exploratorios, cuatro quedaron íntegramente en la zona de incumplimiento, dos íntegramente por debajo del umbral y 78 lo cruzaron. No se aplicó ajuste por comparaciones múltiples. La variación limita la atribución causal y no habilita a cambiar el umbral. En 300 habitaciones con dos ciclos de llegada tardía, Planning pasó de 190,7 a 242,3 ms de p95. No se acreditó prioridad absoluta. Faltan además pruebas más representativas de concurrencia, check-in y check-out, y recursos físicamente independientes.

En 2C.3 el ciclo original de 150 habitaciones con Revenue incluido duró 770 ms de mediana. En 2D.1 el origen se cerró a los 78 ms de mediana y el motor se ejecutó después. El primer dato mide el ciclo completo anterior. Las muestras, arquitectura y fases difieren. No corresponde calcular una mejora porcentual directa del PMS. La observación y cancelación de 2C.5 no se utilizaron.

## Economía orientativa

| Hab. | GB históricos por año proyectados | USD/mes año 1 | Año 3 | Año 5 |
| --- | ---: | ---: | ---: | ---: |
| 66 | 0,097 | 4,14 | 4,18 | 4,22 |
| 150 | 0,160 | 4,15 | 4,22 | 4,30 |
| 300 | 0,258 | 4,17 | 4,29 | 4,41 |

Es una extrapolación mecánica con la misma hipótesis de PostgreSQL permanente para los tres perfiles. La memoria sostenida de esa base domina la estimación y no fue medida en Railway. Un aumento de 0,5 GB medios añade USD 5 mensuales. La CPU y memoria observadas del par de hijos diario prorrateadas dan menos de USD 0,01 mensuales bajo consumo ideal continuo por segundo. No incluye arranques de plataforma, mínimos, servicios residentes, PITR, restauraciones, más cálculos ni impuestos. Mantener el presupuesto anterior como reserva y no contratar todavía.

## Decisión

Conservar el prototipo para revisión. La hipótesis de separar la información y calcular después se sostiene funcionalmente. La de resolver el impacto sobre el PMS permanece pendiente. Una etapa 2D.2 acotada debería contrastar la extracción sola, la transferencia, la escritura histórica y el cálculo posterior con controles estables y aislamiento medible. No se inició.
