# Executive 2D.2 · Resultados del laboratorio

**NO APTO para piloto.** La separación funcional se mantuvo y se pudo medir el trabajo de cada fase. La hipótesis de que esta separación basta para cumplir la prioridad operativa sigue sin demostrarse. El ensayo tampoco permite predecir qué resolvería otro servidor.

PostgreSQL 17.12, Node 24.22.3, Linux, 100 ticks/s, CPU lógicas 0–1 para PMS y 2–3 para Executive, cuota común de 4 CPU y 16 GiB. No se observó throttling de cuota en las ventanas medidas. Dos clústeres con sockets Unix diferentes sobre la misma máquina. Consultar [protocolo, comandos y limitaciones](PROTOCOLO-2D2.md). Sin datos reales, servicios externos ni cambios al PMS compartido.

## Duración

48 bloques medidos por tamaño, un trabajo por fase en cada bloque. Tiempos en ms, p50 / p95 de rango más próximo. La primera columna temporal va desde la adquisición solicitada hasta el cierre del lector, con la sesión de lectura dentro de ese intervalo.

| Habitaciones | Ventana de origen | Sesión adquirida hasta commit | Ocho proyecciones | Envío diagnóstico | Escritura completa | Cálculo desconectado |
|---:|---:|---:|---:|---:|---:|---:|
|66|59,6 / 96,6|41,2 / 56,2|15,4 / 25,1|3,5 / 6,0|35,1 / 60,0|276,6 / 372,2|
|150|72,2 / 113,1|52,8 / 84,4|27,6 / 47,9|6,5 / 11,7|59,9 / 92,8|525,5 / 780,6|
|300|86,4 / 134,0|68,3 / 111,5|43,2 / 69,0|11,4 / 21,9|99,7 / 205,6|927,8 / 1290,3|

Las medianas de origen comunicadas durante la ejecución usaron el promedio de las dos posiciones centrales. Para el informe rige el estimador de rango más próximo de 2D.1. Las medianas anteriores de 66, 78 y 90 ms de 2D.1 proceden de otro diseño y carga. No se atribuye una mejora porcentual a la afinidad.

El motor dentro del cálculo consume 171,4 / 401,2 / 729,0 ms de mediana respectiva. El mayor costo en tiempo y CPU está después de cerrar el origen. El envío de texto por socket local es breve. La ida y vuelta sola dio 1,1 / 2,1 / 3,8 ms. La escritura incluye otro envío, diario, autorización, procesamiento JSONB y confirmación. No se suman ambas mediciones. El inicio de ambos procesos hasta ready duró 1,50 / 1,30 / 1,56 segundos en una observación por tamaño, sin incluir toda la carga diferida de módulos. El cálculo usa un proceso residente.

## Recursos

Medianas. Las columnas con cuatro números siguen el orden extracción, envío de prueba, escritura y cálculo. CPU de proceso en ms y RSS del trabajador al final en MiB. La sesión PG de extracción pertenece al origen. Las otras tres pertenecen a la historia.

| Habitaciones | Entrada JSON en bytes | CPU trabajador | CPU backend PG | RSS trabajador | RSS proceso PMS y coordinador en control |
|---:|---:|---|---|---|---:|
|66|382665|13,6 / 2,8 / 6,9 / 263,3|20 / 0 / 20 / 70|104 / 104 / 104 / 281|639|
|150|877371|23,2 / 5,4 / 11,4 / 538,7|30 / 0 / 40 / 100|110 / 111 / 111 / 418|665|
|300|1747486|44,8 / 9,4 / 15,6 / 913,6|40 / 0 / 70 / 160|122 / 123 / 125 / 347|669|

La resolución de CPU PostgreSQL es 10 ms. Los ceros de transferencia no prueban costo nulo. La memoria incluye caché y retención del proceso. El preparador mantiene objetos y conexiones de prueba, por lo que su RSS no dimensiona el PMS real. Los bytes de entrada son JSON serializado antes de almacenamiento, con una población fija cuyo solapamiento disminuye al avanzar la fecha.

| Habitaciones | Escritura atribuida al backend de preservación, mediana KiB | WAL origen / historia del perfil, MB | Ciclos/s control / extracción / cálculo, mediana |
|---:|---:|---:|---:|
|66|592|8,61 / 18,49|17,5 / 16,9 / 16,7|
|150|704|5,19 / 27,25|10,8 / 10,1 / 10,2|
|300|1060|3,69 / 40,95|5,6 / 5,1 / 5,6|

No se observaron interbloqueos ni cambios en temp_bytes. Hubo cinco lecturas de bloque registradas en cada base de origen y más de 960 mil aciertos de caché. Esta carga no representa almacenamiento frío. En el control de 300 la demora máxima de la sonda del bucle llegó a 224,8 ms. No se probó saturación de disco, falta de RAM ni necesidad de contratar infraestructura.

## Umbral sin cambios

864 ventanas analizadas, 288 de control y 576 con trabajo. Las 36 ventanas de calentamiento están en el registro y se excluyen por diseño. Cada fase comparte los mismos 84 pares de control. Se registraron 70 pares con variación absoluta de p95 de al menos 5 %, frente a 69 en 2D.1. Aumentar de 7–8 a 12 bloques por condición y rodear el trabajo de controles no logró estabilidad.

| Fase | p95 ≥ +5 % sobre 84 | Por encima / por debajo / cruza 5 % en intervalo exploratorio | Sin solapamiento en ningún bloque | Con solapamiento en los 12 |
|---|---:|---:|---:|---:|
| Extracción |46|4 / 5 / 75|42|15|
| Envío diagnóstico |43|3 / 2 / 79|61|4|
| Escritura |43|4 / 2 / 78|32|13|
| Cálculo |46|3 / 2 / 79|0|84|

De 336 comparaciones, 178 incumplieron puntualmente y 311 intervalos cruzaron el umbral. Los 14 intervalos enteramente desfavorables coincidieron con controles variables. En 68 incumplimientos no hubo intersección directa de operación y fase, lo cual deja abiertos ruido, efectos diferidos y diferencias de posición. No se eliminó ninguna comparación del dictamen. En cálculo, donde sí hubo exposición en cada bloque, persisten 46 incumplimientos y 79 intervalos inconclusos.

| Operación | Extracción | Envío | Escritura | Cálculo |
|---|---:|---:|---:|---:|
| Planning |8|4|4|5|
| Disponibilidad |7|5|5|5|
| Búsqueda de reserva |8|6|8|9|
| Alta |7|7|8|10|
| Modificación |5|7|6|6|
| Caja, lectura |5|8|6|5|
| Caja, escritura |6|6|6|6|

Cada celda cuenta incumplimientos sobre 12 combinaciones. En extracción se solaparon 200 consultas de Planning sobre 602 y sólo 30 escrituras de Caja sobre 602. El orden fijo de la secuencia tiende a dejar Caja fuera de las fases breves. Los p99 de las muestras pequeñas pueden coincidir con el máximo.

Ejemplo prioritario en 300 habitaciones, una secuencia tardía y extracción. Planning pasó de p50/p95/p99 de 137,9/179,6/216,5 ms en control a 160,2/215,2/251,5 ms. La repetición dio p95 de 179,1 ms. Se observó exposición en los doce bloques. La diferencia puntual fue +19,9 %, con intervalo de −8,2 % a +54,8 % sobre 29 y 24 muestras. Es una señal a investigar y no una estimación concluyente del impacto.

## Verificación y decisión

* 153 entradas, 153 finales completos y 153 resultados incluidos los prefacios y calentamientos. Se compararon íntegramente 12 pares y 4800 fechas. Coincidieron con el motor y se conservaron las huellas de las 13 tablas controladas en cada hotel. No se observaron errores funcionales en el recorrido principal.
* 62 regresiones aprobadas. La suite adicional de 2D.1-R completó la matriz de 52 casos, la fecha mixta, la protección ante asignaciones inválidas y los controles de recuperación reducida. Pasaron npm run check y la comprobación ampliada de tipos. Una incompatibilidad inicial del tipo de mensaje IPC de cierre se resolvió usando false. La corrida corta de desarrollo no se usó para el dictamen.
* El evaluador termina con código 2 por rendimiento. La verificación complementaria en Python reproduce los recuentos, los percentiles, las diferencias y los solapamientos desde las marcas originales. No constituye una réplica en otra máquina.
* Mantener bloqueado el piloto. Proponer como única continuación una calibración de las sondas sin Executive, con ventanas de control contra control, operaciones iniciadas en posiciones rotativas y tamaños suficientes para acotar el p95 por operación. Conservar 5 % como límite y publicar también los controles fallidos. Sólo si el instrumento demuestra estabilidad tendrá sentido atribuir diferencias al alojamiento de los procesos. Siguen pendientes homologación de Maran, recuperación integral, cargas reales y aislamiento físico.
