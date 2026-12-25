# Executive 2C.4 · Resultado del laboratorio

**Piloto bloqueado.** Esperar un intervalo sin actividad observada permitió diferir lecturas de Revenue y dejar un hueco explícito al agotar la oportunidad. Esta política no garantiza la prioridad operativa cuando el PMS vuelve a trabajar. Hubo operaciones que el sondeo no detectó y p95 por encima del objetivo.

Se utilizó PostgreSQL 17.12 y Node 24.22.3 en Linux, con una cuota de cuatro CPU y un límite de 16 GiB del entorno. Se usaron clústeres descartables y datos sintéticos. Se hicieron pruebas exploratorias cortas en 72 habitaciones y una preliminar en 24 con un solo control. Las cifras siguientes corresponden exclusivamente a las tres ejecuciones completas en serie con dos controles y orden pseudoaleatorio, sin compilaciones ni regresiones concurrentes. Ver ACTIVIDAD.md para el protocolo, métricas y límites.

## Hallazgo que condiciona la decisión

En la serie tardía de 150 habitaciones, los cortes 13 y 16 registraron **cero sondeos ocupados** pese a la carga que comenzó tras la señal de lectura. En el 13 se midió un ciclo de 388 ms y en el 16 dos de 398 y 422 ms. Ambos intentos siguieron hasta confirmar. En el corte 17 el trabajador sí detectó actividad y revirtió incluso después de insertar dentro de la transacción. Sólo la fotografía del intento posterior quedó confirmada.

En ese mismo perfil, con dos ciclos tardíos, el p95 de Planning fue 106,60 ms en el control designado, 109,78 ms al repetirlo y 159,21 ms con captura, un aumento de 49,4% sobre el primero. Con dos ciclos ya activos al solicitar la captura, en la ventana completa se midieron respectivamente 83,58, 94,67 y 83,67 ms. No es válido extrapolar el último resultado a la llegada tardía.

La duración máxima observada de un sondeo de esa serie tardía fue 460,63 ms de extremo a extremo. La duración incluye la espera hasta que Node procesa la respuesta. Una hipótesis es que el cálculo síncrono impide sondear con regularidad y reaccionar enseguida. Estos datos no separan por sí solos el tiempo del motor, la planificación del sistema y el procesamiento en Node. Tampoco miden el máximo intervalo entre sondeos.

## Integridad y cobertura

- Coincidieron 72 pares de fotografías de 400 fechas, 28.800 fechas emparejadas incluyendo tres pares de calentamiento. Cada comparación excluyó sólo los dos instantes de observación. Los cambios de horario no se contabilizaron como ventas. Las huellas de las trece tablas controladas coincidieron antes y después de las ventanas verificadas.
- Los 36 cortes medidos con actividad previa se postergaron y completaron sin cancelaciones. En las 18 ráfagas tardías se completaron los 18 cortes, 16 después de cancelar un intento. No hubo huecos en esas dos series. Un corte completado no acredita que se haya evitado el solapamiento.
- En cada perfil, de siete escenarios dirigidos se completaron cinco y quedaron dos huecos previstos, por actividad continua y por agotar el único intento permitido en ese caso. Un octavo caso iniciado fuera de plazo registró vencimiento. En conjunto hubo nueve huecos deliberados y ninguna fotografía inventada. La operación breve de 1 ms no causó cancelación en ninguno de los tres perfiles.
- En cada perfil se reinició el proceso ante una fotografía y un hueco sin duplicarlos. Se comprobó el apagado y el rechazo por continuidad, permiso y configuración, incluida la revocación durante la espera. En Xenia se comprobaron también congelamiento y restauración. No se hizo una integración con el recuperador compartido.

## Impacto operativo

Cada fila reúne siete operaciones, dos niveles de concurrencia y tres tamaños. Se cuentan combinaciones con incremento del p95 de al menos 5%. La última columna cuenta diferencias absolutas de al menos 5% entre controles sin captura.

| Modalidad y ventana | 24 | 72 | 150 | Total | Controles variables |
| --- | ---: | ---: | ---: | ---: | ---: |
| Inmediata, completa | 8 | 7 | 9 | 24/42 | 33/42 |
| Inmediata, durante solicitud | 14 | 8 | 11 | 33/42 | 36/42 |
| Espera, completa | 9 | 8 | 4 | 21/42 | 34/42 |
| Espera, durante solicitud | 9 | 5 | 3 | 17/42 | 31/42 |
| Espera, ráfaga tardía | 10 | 9 | 7 | 26/42 | 36/42 |

El evaluador terminó con código 2. La comparación durante la solicitud cambia de duración según la modalidad y se amplía con la espera. La comparación de ventana completa reduce ese sesgo. Con tantos controles variables, la diferencia entre 24 y 21 incumplimientos no demuestra una mejora reproducible. No se repitió la réplica filtrada de 2C.3.

## Tiempo y recursos

Medianas por proceso hijo en milisegundos, salvo el p95 y el promedio indicados. La demora se mide desde el horario programado hasta la observación de la fotografía que se conservó. La respuesta incluye la espera, posibles reintentos y el cierre del diario.

| Hab. | Modalidad | Demora p50 | Demora p95 | Respuesta | CPU | Sondeos totales | Media por sondeo |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 24 | Previa | 707 | 728 | 860 | 163 | 387 | 1,20 |
| 72 | Previa | 934 | 1120 | 1315 | 427 | 500 | 1,58 |
| 150 | Previa | 1341 | 1431 | 2016 | 677 | 726 | 1,49 |
| 24 | Tardía | 637 | 673 | 824 | 232 | 185 | 0,86 |
| 72 | Tardía | 654 | 666 | 949 | 526 | 165 | 0,88 |
| 150 | Tardía | 687 | 998 | 1269 | 1011 | 127 | 4,84 |

En la referencia inmediata la mediana de respuesta fue 172, 422 y 705 ms y la de CPU fue 152, 462 y 668 ms respectivamente. La mayor lectura de RSS del hijo al responder en las series medidas fue de unos 353 MiB. Incluye bibliotecas, memoria retenida y el proceso de prueba. No constituye una recomendación de capacidad. No se midieron recuperación anual ni producción ni se repitió la auditoría en PostgreSQL 18.

## Recomendación

Mantener el piloto bloqueado. Una siguiente prueba independiente podría separar el observador del bucle de cálculo únicamente en el laboratorio y medir desde el comienzo de la operación hasta la detección y hasta la cesión efectiva del trabajador. Repetir los controles y cuantificar los intervalos sin sondeo. Si detectar antes no permite ceder a tiempo, descartar la estrategia antes de integrarla. La autorización segura del destino restaurado de 2C.1 sigue siendo una dependencia separada. No hay justificación para contratar infraestructura con estos datos.
