# Executive 2C.3 · Resultados de capturas individuales

**Piloto bloqueado.** El ensayo se realizó en tres clústeres PostgreSQL 17.12 efímeros en serie con Node 24.22.3. Se utilizaron cuatro CPU de cuota y un límite de entorno de 16 GiB. Se excluyeron compilaciones y regresiones simultáneas. Los datos son sintéticos. Ningún hotel generó fotografías reales.

Se ejecutaron 39 pares de capturas completas, de los cuales tres fueron de calentamiento. Coincidieron las 15.600 fechas emparejadas y el documento completo salvo la hora de observación del servidor. En un segundo control, las 39 comparaciones de los indicadores de Revenue coincidieron con la implementación compartida. Se conservaron los permisos de origen y no se observaron diferencias en el contenido de las trece tablas controladas en cada bloque. Las secuencias del preparador pueden avanzar aunque se reviertan las transacciones.

La referencia es la captura de 2C.2 en proceso separado con Revenue vigente. La alternativa filtra las estadías por fecha antes de resolver la asignación física. Ambos procesos se mantienen disponibles. Cada variante tiene sus propios controles. Todas las duraciones son milisegundos salvo indicación expresa.

## Trabajo del capturador

Medianas de doce capturas por tamaño y variante. Las columnas de variación se calculan sobre las medianas. Un signo negativo indica menor duración.

| Hab. | Tick vigente | Tick filtro | Δ % | Revenue vigente | Revenue filtro | Δ % | CPU hijo vigente | CPU hijo filtro | Tick p95 vigente | Tick p95 filtro |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 24 | 230.51 | 163.86 | -28.91 | 100.63 | 59.63 | -40.74 | 191.32 | 159.13 | 318.67 | 338.21 |
| 72 | 428.00 | 358.87 | -16.15 | 234.83 | 151.14 | -35.64 | 429.17 | 327.17 | 723.66 | 463.65 |
| 150 | 769.67 | 597.91 | -22.32 | 454.47 | 264.97 | -41.70 | 721.06 | 578.03 | 1527.73 | 910.95 |

## Selección y tarifas

Repetición diagnóstica posterior a cada par en un snapshot de lectura repetible. Se cronometra el mismo adaptador experimental en los dos órdenes. La selección incluye filtrar, construir las asignaciones y comprobar el inventario y estado. Las cantidades son medianas por captura de 400 fechas.

| Hab. | Asignaciones originales | Con filtro | Selección original | Selección filtro | Tarifas original | Tarifas filtro |
| --- | --- | --- | --- | --- | --- | --- |
| 24 | 127200 | 1830 | 27.68 | 3.74 | 26.87 | 23.88 |
| 72 | 370400 | 5432 | 78.75 | 10.45 | 78.11 | 66.56 |
| 150 | 775200 | 11386 | 162.47 | 28.80 | 157.03 | 147.51 |

## CPU, conexión y PostgreSQL

Medianas por captura. CPU del proceso incluye los hilos auxiliares de Node. CPU del hilo principal incluye ejecución nativa. CPU PostgreSQL corresponde al backend del trabajador con resolución de 10 ms. Las duraciones servidor se obtuvieron separadamente del registro de PostgreSQL. Esperas y muestras suman las doce ventanas con captura.

| Hab. | Variante | CPU hilo | CPU PG | Duración PG | Conexión | Bucle activo | Bucle inactivo | Lock | IO | Muestras |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 24 | Vigente | 125.71 | 70 | 67.69 | 0.25 | 151.21 | 74.69 | 0 | 3 | 313 |
| 24 | Filtro | 98.15 | 60 | 58.44 | 0.23 | 117.80 | 65.60 | 0 | 3 | 314 |
| 72 | Vigente | 307.70 | 90 | 100.96 | 0.25 | 334.66 | 92.84 | 0 | 0 | 365 |
| 72 | Filtro | 253.02 | 90 | 103.19 | 0.24 | 261.05 | 94.18 | 0 | 2 | 378 |
| 150 | Vigente | 598.72 | 140 | 155.83 | 0.28 | 637.15 | 139.62 | 0 | 0 | 495 |
| 150 | Filtro | 429.80 | 140 | 156.76 | 0.23 | 456.55 | 151.99 | 0 | 3 | 472 |

## Fases del documento y memoria del trabajador

Medianas por captura. Las primeras lecturas se solapan. Se informa su intervalo de pared. Estas mediciones se superponen a las de CPU y PostgreSQL. El máximo RSS es acumulado del hijo, incluidos runtime y comprobaciones. No es el consumo incremental de una captura.

| Hab. | Variante | Ventana SQL Revenue | Lecturas extra | Categorías y clasificación | Conciliación | Codificar y enviar | Espera de guardado | Δ RSS MiB | RSS máx. MiB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 24 | Vigente | 5.47 | 5.04 | 16.85 | 3.92 | 5.55 | 30.72 | 3.23 | 262.55 |
| 24 | Filtro | 6.69 | 5.53 | 19.10 | 4.73 | 5.33 | 25.08 | 2.75 | 332.04 |
| 72 | Vigente | 13.97 | 11.72 | 42.03 | 6.04 | 7.58 | 57.88 | 3.43 | 344.00 |
| 72 | Filtro | 12.72 | 12.14 | 56.89 | 7.72 | 7.35 | 50.85 | 3.38 | 365.58 |
| 150 | Vigente | 25.02 | 23.15 | 100.80 | 11.64 | 12.36 | 95.13 | 0.39 | 354.92 |
| 150 | Filtro | 18.81 | 15.05 | 104.01 | 12.60 | 12.26 | 106.39 | 2.75 | 362.33 |

## Resultados operativos

P95 de operaciones iniciadas durante la captura. Se aplica el mismo intervalo al control apagado y al preparado inactivo. El incremento toma el control preparado. El último porcentaje usa la ventana completa. Los tamaños de muestra corresponden al intervalo de coincidencia en control inactivo y captura. Un valor extremo puede mover el p95 con pocas observaciones.

### 24 habitaciones · Vigente

| Ciclos simultáneos | Operación | n control / captura | Apagado | Inactivo | Captura | Δ ms | Δ % | Δ ventana % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Planning | 54 / 42 | 13.58 | 13.01 | 20.47 | 7.45 | 57.28 | 34.87 |
| 1 | Disponibilidad | 52 / 42 | 5.14 | 7.26 | 5.45 | -1.81 | -24.90 | -25.92 |
| 1 | Consulta reserva | 53 / 41 | 3.58 | 7.38 | 4.93 | -2.46 | -33.28 | -21.82 |
| 1 | Alta reserva | 54 / 41 | 5.20 | 6.98 | 7.22 | 0.24 | 3.47 | 1.89 |
| 1 | Modificación | 54 / 41 | 5.85 | 7.45 | 10.23 | 2.77 | 37.21 | 20.81 |
| 1 | Lectura Caja | 54 / 41 | 1.42 | 1.74 | 2.05 | 0.30 | 17.46 | -3.94 |
| 1 | Movimiento Caja | 54 / 41 | 0.69 | 1.28 | 1.52 | 0.25 | 19.22 | -24.99 |
| 2 | Planning | 71 / 57 | 17.47 | 19.16 | 25.32 | 6.17 | 32.20 | 8.97 |
| 2 | Disponibilidad | 69 / 56 | 6.04 | 4.42 | 8.44 | 4.03 | 91.16 | 47.89 |
| 2 | Consulta reserva | 70 / 58 | 5.72 | 6.18 | 11.11 | 4.92 | 79.60 | 31.34 |
| 2 | Alta reserva | 71 / 57 | 12.79 | 19.39 | 20.71 | 1.32 | 6.82 | 4.77 |
| 2 | Modificación | 67 / 58 | 14.14 | 18.69 | 25.69 | 6.99 | 37.41 | 32.29 |
| 2 | Lectura Caja | 71 / 57 | 2.66 | 3.28 | 5.11 | 1.83 | 55.85 | 17.43 |
| 2 | Movimiento Caja | 70 / 56 | 1.40 | 2.03 | 2.98 | 0.95 | 46.82 | 14.27 |

### 24 habitaciones · Filtro

| Ciclos simultáneos | Operación | n control / captura | Apagado | Inactivo | Captura | Δ ms | Δ % | Δ ventana % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Planning | 48 / 38 | 19.87 | 20.09 | 18.76 | -1.33 | -6.61 | 6.90 |
| 1 | Disponibilidad | 47 / 38 | 4.75 | 6.16 | 6.48 | 0.32 | 5.15 | -49.46 |
| 1 | Consulta reserva | 48 / 39 | 3.83 | 4.22 | 13.13 | 8.91 | 210.97 | 40.19 |
| 1 | Alta reserva | 49 / 40 | 6.22 | 7.14 | 8.90 | 1.76 | 24.57 | 16.87 |
| 1 | Modificación | 48 / 39 | 6.09 | 11.34 | 9.49 | -1.84 | -16.26 | -6.21 |
| 1 | Lectura Caja | 46 / 39 | 1.78 | 1.75 | 4.31 | 2.56 | 145.87 | 7.60 |
| 1 | Movimiento Caja | 46 / 39 | 0.75 | 0.83 | 2.23 | 1.40 | 169.16 | -40.32 |
| 2 | Planning | 59 / 44 | 24.64 | 21.10 | 27.92 | 6.82 | 32.29 | 25.70 |
| 2 | Disponibilidad | 59 / 43 | 6.45 | 2.35 | 4.78 | 2.43 | 103.39 | -6.43 |
| 2 | Consulta reserva | 60 / 41 | 10.64 | 7.39 | 8.24 | 0.84 | 11.38 | 11.38 |
| 2 | Alta reserva | 59 / 45 | 16.52 | 14.12 | 27.11 | 12.99 | 91.98 | 26.11 |
| 2 | Modificación | 60 / 46 | 18.03 | 13.65 | 21.87 | 8.22 | 60.22 | 49.30 |
| 2 | Lectura Caja | 59 / 45 | 4.12 | 2.11 | 4.66 | 2.55 | 120.96 | 84.84 |
| 2 | Movimiento Caja | 59 / 45 | 1.30 | 1.18 | 5.84 | 4.66 | 396.01 | 216.56 |

### 72 habitaciones · Vigente

| Ciclos simultáneos | Operación | n control / captura | Apagado | Inactivo | Captura | Δ ms | Δ % | Δ ventana % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Planning | 72 / 52 | 43.00 | 38.16 | 47.32 | 9.17 | 24.03 | 20.80 |
| 1 | Disponibilidad | 73 / 54 | 7.08 | 9.06 | 16.26 | 7.21 | 79.54 | 34.31 |
| 1 | Consulta reserva | 73 / 55 | 4.69 | 4.97 | 15.61 | 10.65 | 214.40 | 121.00 |
| 1 | Alta reserva | 75 / 54 | 8.27 | 10.82 | 17.56 | 6.74 | 62.35 | 41.24 |
| 1 | Modificación | 74 / 51 | 7.80 | 7.29 | 9.86 | 2.58 | 35.35 | 26.62 |
| 1 | Lectura Caja | 74 / 52 | 1.88 | 1.79 | 2.24 | 0.45 | 25.28 | 24.46 |
| 1 | Movimiento Caja | 74 / 52 | 1.17 | 1.08 | 2.09 | 1.01 | 93.17 | 25.77 |
| 2 | Planning | 75 / 59 | 56.07 | 43.73 | 58.24 | 14.51 | 33.19 | 28.85 |
| 2 | Disponibilidad | 77 / 60 | 7.36 | 9.29 | 10.37 | 1.08 | 11.63 | -1.10 |
| 2 | Consulta reserva | 78 / 59 | 11.53 | 12.11 | 26.54 | 14.43 | 119.13 | 71.39 |
| 2 | Alta reserva | 78 / 59 | 32.60 | 28.22 | 38.67 | 10.45 | 37.02 | 38.00 |
| 2 | Modificación | 78 / 58 | 32.12 | 31.94 | 35.90 | 3.95 | 12.38 | 5.11 |
| 2 | Lectura Caja | 76 / 60 | 4.47 | 4.49 | 4.15 | -0.33 | -7.41 | 15.31 |
| 2 | Movimiento Caja | 75 / 59 | 7.39 | 8.95 | 14.10 | 5.14 | 57.46 | 165.97 |

### 72 habitaciones · Filtro

| Ciclos simultáneos | Operación | n control / captura | Apagado | Inactivo | Captura | Δ ms | Δ % | Δ ventana % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Planning | 54 / 46 | 36.25 | 31.91 | 40.98 | 9.07 | 28.42 | 18.15 |
| 1 | Disponibilidad | 53 / 45 | 11.60 | 13.64 | 8.71 | -4.93 | -36.12 | -23.78 |
| 1 | Consulta reserva | 53 / 46 | 5.79 | 5.82 | 5.48 | -0.34 | -5.90 | 41.43 |
| 1 | Alta reserva | 54 / 47 | 6.23 | 8.82 | 10.40 | 1.58 | 17.94 | 13.48 |
| 1 | Modificación | 54 / 44 | 6.89 | 7.31 | 7.14 | -0.18 | -2.40 | 0.07 |
| 1 | Lectura Caja | 55 / 44 | 2.08 | 1.76 | 3.21 | 1.45 | 82.09 | 45.47 |
| 1 | Movimiento Caja | 54 / 44 | 1.28 | 1.04 | 2.40 | 1.36 | 131.40 | 81.34 |
| 2 | Planning | 62 / 50 | 32.96 | 49.37 | 57.41 | 8.04 | 16.29 | 12.01 |
| 2 | Disponibilidad | 60 / 49 | 8.52 | 9.07 | 10.42 | 1.35 | 14.90 | 16.44 |
| 2 | Consulta reserva | 63 / 51 | 6.18 | 9.61 | 19.57 | 9.96 | 103.70 | 23.96 |
| 2 | Alta reserva | 62 / 52 | 27.36 | 31.18 | 39.85 | 8.68 | 27.83 | 7.67 |
| 2 | Modificación | 61 / 53 | 28.20 | 32.72 | 37.27 | 4.54 | 13.88 | 1.93 |
| 2 | Lectura Caja | 61 / 49 | 4.15 | 5.22 | 4.15 | -1.08 | -20.65 | -11.74 |
| 2 | Movimiento Caja | 61 / 49 | 7.79 | 2.32 | 3.16 | 0.83 | 35.81 | 94.93 |

### 150 habitaciones · Vigente

| Ciclos simultáneos | Operación | n control / captura | Apagado | Inactivo | Captura | Δ ms | Δ % | Δ ventana % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Planning | 72 / 66 | 90.60 | 61.77 | 81.50 | 19.73 | 31.95 | 26.55 |
| 1 | Disponibilidad | 73 / 65 | 14.25 | 10.03 | 12.91 | 2.87 | 28.61 | 29.17 |
| 1 | Consulta reserva | 76 / 66 | 4.91 | 5.55 | 8.02 | 2.47 | 44.56 | 44.95 |
| 1 | Alta reserva | 76 / 66 | 9.95 | 9.13 | 18.86 | 9.73 | 106.62 | 104.10 |
| 1 | Modificación | 76 / 66 | 7.73 | 8.88 | 13.49 | 4.61 | 51.93 | 40.16 |
| 1 | Lectura Caja | 74 / 66 | 2.06 | 2.02 | 2.34 | 0.31 | 15.49 | 19.43 |
| 1 | Movimiento Caja | 74 / 66 | 1.03 | 0.83 | 1.89 | 1.06 | 128.03 | 78.58 |
| 2 | Planning | 80 / 64 | 102.55 | 96.44 | 110.16 | 13.72 | 14.22 | 15.58 |
| 2 | Disponibilidad | 75 / 61 | 15.15 | 17.27 | 28.25 | 10.98 | 63.61 | 63.61 |
| 2 | Consulta reserva | 74 / 63 | 27.40 | 21.38 | 41.62 | 20.24 | 94.68 | 76.84 |
| 2 | Alta reserva | 76 / 66 | 51.48 | 54.13 | 54.45 | 0.32 | 0.59 | 4.68 |
| 2 | Modificación | 82 / 65 | 47.02 | 51.47 | 48.82 | -2.65 | -5.16 | -1.34 |
| 2 | Lectura Caja | 81 / 65 | 24.65 | 4.60 | 26.68 | 22.08 | 479.82 | 269.58 |
| 2 | Movimiento Caja | 80 / 65 | 7.88 | 6.03 | 8.80 | 2.76 | 45.85 | 38.46 |

### 150 habitaciones · Filtro

| Ciclos simultáneos | Operación | n control / captura | Apagado | Inactivo | Captura | Δ ms | Δ % | Δ ventana % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Planning | 61 / 49 | 86.51 | 58.09 | 91.27 | 33.18 | 57.12 | 48.79 |
| 1 | Disponibilidad | 57 / 47 | 10.55 | 12.07 | 11.54 | -0.53 | -4.35 | 11.24 |
| 1 | Consulta reserva | 61 / 50 | 5.67 | 4.01 | 6.20 | 2.19 | 54.71 | 11.64 |
| 1 | Alta reserva | 61 / 50 | 10.35 | 8.73 | 12.17 | 3.44 | 39.37 | 33.01 |
| 1 | Modificación | 60 / 48 | 7.42 | 7.00 | 9.93 | 2.94 | 41.94 | 29.55 |
| 1 | Lectura Caja | 61 / 48 | 1.99 | 2.04 | 2.43 | 0.39 | 19.32 | 26.23 |
| 1 | Movimiento Caja | 61 / 48 | 1.01 | 0.93 | 1.08 | 0.15 | 16.38 | -22.11 |
| 2 | Planning | 65 / 46 | 88.91 | 80.87 | 112.90 | 32.03 | 39.61 | 56.94 |
| 2 | Disponibilidad | 60 / 50 | 11.78 | 11.73 | 19.84 | 8.11 | 69.17 | 127.03 |
| 2 | Consulta reserva | 62 / 50 | 33.67 | 14.18 | 47.68 | 33.51 | 236.38 | 123.12 |
| 2 | Alta reserva | 67 / 51 | 52.33 | 51.51 | 66.39 | 14.88 | 28.89 | 10.37 |
| 2 | Modificación | 68 / 50 | 43.63 | 50.93 | 56.58 | 5.65 | 11.09 | 10.62 |
| 2 | Lectura Caja | 66 / 47 | 25.52 | 20.02 | 10.24 | -9.77 | -48.82 | -65.98 |
| 2 | Movimiento Caja | 65 / 47 | 7.88 | 5.79 | 16.05 | 10.26 | 177.15 | 21.55 |

## Pausas del proceso que ejecuta las operaciones

Máximo retraso observado sobre el temporizador de 5 ms en las seis ventanas de cada combinación. Incluye trabajo ordinario del PMS y no se atribuye por completo al capturador.

| Hab. | Variante | Ciclos simultáneos | Apagado | Inactivo | Captura |
| --- | --- | --- | --- | --- | --- |
| 24 | Vigente | 1 | 12.29 | 8.90 | 24.25 |
| 24 | Vigente | 2 | 24.74 | 12.96 | 16.76 |
| 24 | Filtro | 1 | 57.95 | 13.25 | 22.21 |
| 24 | Filtro | 2 | 12.14 | 12.29 | 11.52 |
| 72 | Vigente | 1 | 41.23 | 32.76 | 51.85 |
| 72 | Vigente | 2 | 30.99 | 52.60 | 42.94 |
| 72 | Filtro | 1 | 55.95 | 31.23 | 54.19 |
| 72 | Filtro | 2 | 27.82 | 78.35 | 24.43 |
| 150 | Vigente | 1 | 97.77 | 72.08 | 54.11 |
| 150 | Vigente | 2 | 35.77 | 48.81 | 53.84 |
| 150 | Filtro | 1 | 93.06 | 40.76 | 126.87 |
| 150 | Filtro | 2 | 53.76 | 45.17 | 75.05 |

## Decisión

- 24 habitaciones. Con el filtro, 12 de 14 comparaciones alcanzaron o superaron el 5% en coincidencia y 10 de 14 al considerar la ventana completa.
- 72 habitaciones. Con el filtro, 10 de 14 comparaciones alcanzaron o superaron el 5% en coincidencia y 10 de 14 al considerar la ventana completa.
- 150 habitaciones. Con el filtro, 12 de 14 comparaciones alcanzaron o superaron el 5% en coincidencia y 12 de 14 al considerar la ventana completa.

El porcentaje de variación de una operación entre dos modalidades con bases distintas no es una estimación causal. Sólo se compara cada captura con sus propios controles. En particular, reducir la duración del cálculo reduce el período expuesto y cambia cuántas operaciones entran en la muestra. El resultado no autoriza cambiar Revenue ni presupuestar servidores.

La recuperación segura sigue siendo una dependencia independiente. No se probaron PostgreSQL 18, producción, consolidación entre hoteles ni respaldos de volumen anual en esta etapa. Para reproducir el ensayo, consultar INDIVIDUAL.md y los registros adjuntos. El resultado de rendimiento no cambia los controles de 2C.1.

## Interpretación para revisión

En el perfil de 150 habitaciones, el filtro redujo las llamadas a assignmentOn en la selección de Revenue de 775.200 a 11.386 en el p50 del control diagnóstico. La CPU del hilo principal bajó de 599 a 430 ms, mientras la del backend permaneció en 140 ms. La espera mediana de adquisición del pool fue inferior a 0,3 ms en los seis casos. Las muestras de este trabajador no registraron esperas Lock. No se descartan bloqueos breves ni competencia por recursos del equipo.

La menor duración no garantiza una mejora en cada operación. En el perfil pequeño el p95 de tick subió de 319 a 338 ms. En el grande el p95 de Planning con el filtro y un ciclo activo fue de 91,27 ms frente a 58,09 ms del control inactivo y 86,51 ms del control apagado. La dispersión de los controles impide atribuir toda la diferencia a la captura. El filtro excedió el objetivo durante la coincidencia en 34 de 42 combinaciones y en 32 de 42 al tomar la ventana completa. No se recomienda integrar la réplica, cambiar el motor compartido ni comprar infraestructura basándose en estos datos.

Una siguiente prueba acotada podría evaluar la espera de un intervalo de baja actividad antes de iniciar una única captura. Medir en pares aleatorizados y repetir controles sin captura. Incluir el caso sin intervalo libre, con un límite explícito y registro del hueco. No retrasar operaciones del PMS ni fabricar fotografías. Esta propuesta queda sin implementar.
