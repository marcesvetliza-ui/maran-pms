# Executive 2C.5 · Decisión sobre la estrategia

**Descartar la integración de la espera con cancelación cooperativa en su forma ensayada. Mantener bloqueado el piloto.** La detección temprana no basta. Revenue puede continuar trabajando durante buena parte de la ráfaga aunque ya exista una señal positiva en otro hilo. Se mantiene la captura de laboratorio como referencia para evaluar alternativas.

Se ejecutó en Linux, Node 24.22.3, PostgreSQL 17.12, cuatro CPU de cuota y límite de entorno de 16 GiB. Se usaron bases aisladas y datos sintéticos. Se conservaron los controles de permisos y la lectura consistente en Executive. No se cambió Revenue, el PMS ni la recuperación. Ver CESION.md para el protocolo.

## Fallo observado y tratamiento

En la primera ejecución completa solicitada para 150 habitaciones falló el caso dirigido de Caja, corte 12. Se esperaba una sola cancelación. Hubo dos fallos con motivo activity:DETECTED y una confirmación en el tercer intento. La segunda señal apareció unos 1.349 ms después de la primera, cuando el movimiento de duración programada de 550 ms ya debía haber terminado. La consulta de actividad es conservadora y no identifica el origen. No se puede asegurar que fuese otro usuario, mantenimiento ni una falsa alarma. La prueba se detuvo en la aserción y no llegó a comprobar la igualdad económica de ese corte.

Se conserva el registro 150-first.log. Sus seis ráfagas tardías por variante ya habían concluido. En esa ejecución el observador anterior detectó una de seis y el separado seis de seis. Con el separado las medianas desde el arranque fueron 29,5 ms hasta detectar, 471,3 ms hasta abandonar el cálculo y 476,9 ms hasta finalizar la reversión y el registro. No se mezclaron esas muestras con la repetición. Se repitió el perfil entero con el mismo código, semilla y aserciones. El fallo original sigue siendo una advertencia sobre reproducibilidad y posibles reintentos adicionales.

## Resultados de los tres perfiles terminados

La repetición de 150 habitaciones pasó sin cambios. La tabla usa esa repetición y los perfiles completos de 24 y 72. Se utilizó rango más cercano para cada mediana, sin imputar tiempos a las omisiones. La primera de 150 se conserva aparte. Los tiempos son milisegundos. Detección, abandono y cierre se cuentan desde el inicio de la ráfaga. El cierre incluye rollback y diario. La reacción y CPU del hilo principal se cuentan desde la detección, respectivamente hasta abandono y hasta cierre.

| Hab. | Observador | Detectadas | Detección | Abandono | Cierre | Reacción | CPU principal posterior |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 24 | Original | 6/6 | 91,3 | 91,4 | 93,5 | 0,1 | 0 |
| 24 | Separado | 6/6 | 29,2 | 77,3 | 81,2 | 48,1 | 50 |
| 72 | Original | 6/6 | 214,3 | 214,4 | 218,2 | 0,1 | 0 |
| 72 | Separado | 6/6 | 28,4 | 227,7 | 230,6 | 193,7 | 170 |
| 150 | Original | 3/6 | 29,8 | 433,2 | 438,3 | 408,0 | 410 |
| 150 | Separado | 6/6 | 28,5 | 393,2 | 397,0 | 364,7 | 360 |

Cada columna se resume por separado. La mediana de las diferencias puede diferir de la diferencia de las medianas. La resolución de la CPU principal es 10 ms. Una detección tardía del observador original puede dejar poco trabajo pendiente cuando por fin detecta actividad. Eso explica por qué importa medir también desde el inicio de la operación. Para 150 habitaciones se comparan tiempos condicionales sobre tres detecciones frente a seis.

La CPU mediana de todo el proceso hijo desde la detección hasta el cierre en la variante separada fue 55,9, 198,8 y 393,3 ms respectivamente. La CPU del corte entero, incluidos arranque del observador y reintentos, fue de 553, 865 y 1406 ms con separación frente a 228, 607 y 764 ms con el observador original. La diferencia incluye intentos no cancelados en la referencia y el coste del hilo por intento. No mide exclusivamente el coste del sondeo.

## Latencia y controles

Cantidad de combinaciones de operación y concurrencia con aumento de p95 igual o superior al 5% sobre el control designado. La última columna cuenta diferencias absolutas de al menos 5% al repetir los controles de la variante separada sin capturar.

| Habitaciones | Original | Separado | Controles variables |
| --- | ---: | ---: | ---: |
| 24 | 10/14 | 7/14 | 12/14 |
| 72 | 9/14 | 8/14 | 11/14 |
| 150 | 6/14 | 13/14 | 9/14 |
| Total | 25/42 | 28/42 | 32/42 |

Con 150 habitaciones y dos ciclos simultáneos, Planning en la variante separada registró un p95 de 95,82 ms en el control, 82,41 ms en la repetición y 147,67 ms en la ráfaga con Executive. El incremento medido fue 54,1%. La dispersión entre controles y las tres ventanas por nivel de carga impiden atribuir cada diferencia al trabajador o afirmar que una variante siempre sea peor. El evaluador devolvió código 2, NO APTO. Una copia de los registros sin una entrada de diario fue rechazada con código 1.

## Integridad y alcance

Se comprobaron 42 pares de fotografías de 400 fechas, 16.800 fechas emparejadas incluyendo calentamientos, y nueve huecos previstos en las ejecuciones completas. Las 18 ráfagas con hilo separado acabaron con fotografía tras cancelar y reintentar. La operación breve de 1 ms escapó al sondeo en los tres escenarios dirigidos. Se mantuvieron los controles de huellas operativas, permisos, continuidad, reinicio y estados de Xenia. Las 62 regresiones, el chequeo completo de TypeScript y la comprobación que incluye las pruebas pasaron. No se repitieron la recuperación anual, los perfiles completos anteriores de 2C.4 ni PostgreSQL 18.

La prueba no permite dimensionar servidores. La política ensayada no acredita prioridad del PMS. La dependencia de aislamiento y reautorización al restaurar continúa abierta. Como único paso posterior se propone evaluar en papel alternativas que limiten el trabajo de cálculo que puede coincidir con una operación, antes de autorizar otro experimento.
