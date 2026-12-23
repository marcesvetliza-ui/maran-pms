# 2D.3 · Dictamen para el propietario

**Decisión C.** El laboratorio no resuelve con precisión el margen del 5 %. Mantener bloqueado el piloto y terminar aquí la calibración local. Conservar la arquitectura de extracción corta y cálculo histórico separado. Planning mostró un costo repetido bajo coincidencia deliberada que merece atención. No se identificó una modificación del núcleo o una compra de capacidad que permita garantizar el objetivo.

## Alcance y fiabilidad

Base db71c224ed1ac9c02095e057a86bb5e6cec3b602, protocolo 2a8e2d8fe0ea00209032bfd7db67c3c00bcd380e. Node 24.22.3 y PostgreSQL 17.12. Primera prueba corta excluida por una colisión de la reserva auxiliar del preparador, corregida y conservada. Se corrigió además el tipo de cliente utilizado para los planes. Una única ejecución completa, 369 s, sin repeticiones adaptativas. TypeScript general y ampliado aprobados. Los tres perfiles sintéticos pasaron la equivalencia inicial de 400 fechas y las verificaciones de las trece tablas. Cada historia acabó con 25 entradas, 25 salidas y 50 eventos de diario. No se comprobó una restauración anual. El contador del corredor indica una suite, dentro de la cual se ejecutaron 576 brazos incluidos los cortes diarios.

[Protocolo fijado antes de medir](PROTOCOLO-2D3.md) · [Método y límites](METODO-2D3.md) · [Propuesta Railway](RAILWAY-2D3.md)

## Calibración y decisión estadística

36 pares por perfil y régimen de estrés o control, tres ciclos por brazo, 108 latencias por operación y brazo. Tamaño efectivo aproximado entre 12,2 y 36 pares en A/A y entre 18 y 36 en estrés. Se conserva la dependencia dentro de grupos de tres pares. La prueba de autocorrelación residual descriptiva señaló el alta de 66 en estrés. La ausencia de señal en las otras celdas no demuestra independencia.

* A/A sin trabajo de Executive. 15 de 21 diferencias de p95 tuvieron magnitud ≥5 %, seis aumentaron en al menos 5 %. Ningún intervalo simultáneo acreditó no inferioridad. El p95 de Planning A/A cambió −9,6 %, −19,5 % y −4,9 % en 66, 150 y 300 respectivamente. La diferencia entre el primer y último tercio del control de Planning fue −28,8 %, −43,7 % y +48,7 %. Hay deriva en ambos sentidos.
* Estrés. Nueve aumentos puntuales ≥5 % en 21 celdas, un intervalo por encima del margen, veinte inconclusos y ninguno enteramente por debajo. Las mejoras aparentes tampoco acreditan seguridad. En la variante de remuestreo por pares individuales cambia la conclusión de la única celda por encima. Falta robustez para decidir B. Tampoco hubo un subconjunto calibrado que permita decidir D.
* Potencia. Ninguna celda satisfizo la calibración. Para un efecto de +5 %, la probabilidad condicional máxima de detectar aumento fue 40,2 %. A efecto cero, el máximo de demostrar no inferioridad fue 58,3 %. Ambos están por debajo de la meta de 80 %. Las estimaciones condicionales son especialmente frágiles en colas con pocas observaciones. Se conservaron las 105 combinaciones en sensibilidad.csv.

| Efecto simulado sobre B | Aumentos detectados en 21 celdas | Mediana condicional de detección |
|---:|---:|---:|
|0 %|0|0,47 %|
|2 %|0|0,56 %|
|5 %|0|0,56 %|
|10 %|0|0,84 %|
|20 %|1|0,86 %|

Los porcentajes de la última columna provienen del modelo de errores remuestreados, no de ensayos físicos adicionales. El ensayo carece de precisión con esta combinación de carga, tamaño, percentil y protección por multiplicidad. Cambiar de alojamiento por sí solo no garantiza potencia.

## Planning

Tiempos de almacenamiento más serialización en ms. Cada celda de latencia muestra control / extracción. Las columnas de diferencias usan el p95 de todas las operaciones del bloque.

| Habitaciones | p50 | p95 | p99 | Máximo | Δ ms | Δ % | IC simultáneo aprox. de Δ % |
|---:|---:|---:|---:|---:|---:|---:|---:|
|66|22,67 / 24,01|33,40 / 38,56|43,04 / 44,12|44,48 / 55,07|5,16|15,46|−15,28 a 42,76|
|150|44,76 / 47,37|57,44 / 72,39|63,77 / 110,56|65,46 / 120,90|14,95|26,02|7,62 a 106,65|
|300|102,49 / 110,33|142,10 / 152,65|154,78 / 169,20|183,43 / 187,49|10,55|7,42|−14,00 a 24,58|

En 300 se reprodujo la dirección desfavorable del caso 179,6 → 215,2 ms de 2D.2. La magnitud fue menor y cambió el diseño de carga. En 150 la agrupación primaria dio un exceso, pero sin agrupar el límite inferior pasó a +0,99 %. La calibración de ese perfil mostró una diferencia absoluta A/A de 19,5 %. No descartar el hallazgo, ni prometer que se repetirá en otro entorno.

**Primer Planning de cada brazo.** Hubo coincidencia con el lector en los 108 primeros Planning activos. El activo fue más lento en 33, 35 y 32 pares sobre 36, respectivamente. Los p95 de ese subconjunto fueron 36,74 → 44,12, 59,84 → 106,03 y 144,30 → 164,93 ms. Es evidencia descriptiva más consistente en dirección que el p95 agregado. No sustituye el contraste predefinido. En 300 el aumento agregado fue +12,5 % con el activo primero y +7,8 % con el activo último. En 66 cambió de −4,0 % a +22,2 %. La primera pasada de calentamiento de cada perfil tardó 102,9, 319,5 y 184,4 ms en 66, 150 y 300. El orden de perfiles fue 300, 66, 150.

| Habitaciones | Tramo SQL mediano del primer Planning, ms | Fuera de SQL, ms | CPU del lector PG, ms | Ventana de origen p50 / p95, ms | SQL simultáneo / misma tabla, sobre 36 |
|---:|---:|---:|---:|---:|---:|
|66|12,85 → 18,19|9,89 → 13,35|10|44,31 / 76,91|35 / 17|
|150|31,10 → 37,65|20,42 → 25,66|20|61,93 / 151,85|35 / 27|
|300|46,68 → 62,99|56,00 → 58,66|30|78,19 / 142,46|36 / 21|

En 300 el cliente SQL concentró el cambio de mediana. Las llamadas concurrentes de cliente no demuestran ejecución simultánea del servidor. Se observó ClientWrite del PMS 64 veces en control y 89 con lector, con distintas duraciones de muestreo. Es compatible con espera de entrega o consumo de resultados. Hubo una conexión adicional en la mediana (3 → 4 incluida actividad ociosa y excluido el monitor). CPU mediana de los backends del PMS por brazo 110 ms en ambos casos, con otros 30 ms del lector de origen en el activo. RSS mediana del proceso PMS 618 MiB en ambos. Tiempo de GC solapado mediano 11,6 → 10,9 ms y serialización 2,41 → 2,60 ms. La duración observada del lector no mide por sí sola la duración causal de una interferencia.

Se obtuvieron 11 planes distintos de lectura del PMS y ocho del adaptador por perfil. En 300 sumaron 533 y 789 aciertos de buffers, sin lecturas de disco en los planes. Un recorrido secuencial del lector devolvió 3886 reservas en 1,24 ms de servidor en la pasada separada. El PMS también recorrió reservas. No se justifica añadir índices con esta evidencia. El resto del tiempo puede incluir protocolo, colas de cliente, decodificación y contención de CPU. No se identificó un cuello de botella único.

En los tres perfiles se registraron seis lecturas de bloque frente a más de dos millones de aciertos, ningún interbloqueo, sin archivos temporales registrados ni throttling observado. Se contabilizaron 3, 2 y 10 intervenciones acumuladas de autoanálisis o autovacuum respectivamente, y un checkpoint en el tramo de 150. No se puede atribuir una medición concreta a estos contadores diferidos. El monitor no observó esperas de tipo Lock en 31001 muestras. Pudo perder esperas cortas. Ninguna operación de la serie final falló ni agotó su plazo. Los contadores detallados y los planes están en diagnostico.csv y report.json.

En los 250 ms posteriores al cierre el p95 descriptivo de Planning cambió −0,8, +0,4 y +11,5 ms, respectivamente, con 69, 67 y 64 observaciones. Selección dependiente del tiempo y sin atribución causal. El CSV de exposición incluye las demás operaciones. Por ejemplo en 300 sólo dos escrituras de Caja se solaparon con la extracción. El resultado de estrés prioriza Planning, sin inferencias fuertes sobre Caja.

## Frecuencia e impacto empresarial

Separado del estrés, se ensayaron 72 cortes completos y sus controles. Supuestos de llegada uniforme, no tráfico autorizado de un hotel. Las ventanas de un segundo contienen tres operaciones en 36 días normales y siete en 36 días pico, más sus controles. Ninguna se superpuso con la conexión operativa. Una modificación en el perfil de 300 se cruzó con la preservación tras cerrar el origen y pasó de 6,92 a 33,05 ms. Un solo caso no identifica causa. No hubo tamaño suficiente para inferir un p95 diario. El cálculo posterior quedó fuera de esas ventanas.

| Habitaciones | Origen normal / pico p50, ms | Captura completa normal / pico p50, ms | Inicios esperados durante lectura por 1000 cortes normales / pico |
|---:|---:|---:|---:|
|66|32,4 / 35,3|87,0 / 81,6|1,43 / 10,26|
|150|38,4 / 33,7|143,1 / 102,0|3,39 / 8,93|
|300|41,4 / 45,5|189,7 / 168,0|2,10 / 12,92|

Expectativa = tasa asumida por segundo × duración media de sesión en segundos. Es una frecuencia de inicios, no incluye operaciones ya en curso, ráfagas extraordinarias ni reintentos. Los perfiles comparten mezcla uniforme y equiprobable de operaciones. Una exposición diaria baja bajo estas hipótesis no compensa el incidente en la cola. No se midió la percepción de un recepcionista.

**Criterios complementarios sólo para discusión.** Mantener p95 por operación inferior a +5 % y exigir evidencia suficiente. Añadir como alarmas independientes, sujetas a acuerdo, +10 ms de p95 en Planning o +5 ms en una escritura, cualquier error o timeout atribuible y más de una operación expuesta cada cien cortes bajo carga representativa. Contar las ya iniciadas y reportar por separado las críticas y los eventos posteriores al cierre. Son ejemplos de guardas, no umbrales aplicados ni excepciones al margen.

## Volumen y presupuesto

Medición final de 25 entradas y resultados por hotel, 50 eventos y una fila de configuración. MB decimales. Las columnas de relaciones incluyen índices, TOAST y espacio auxiliar. El índice principal se muestra como subconjunto. El tamaño de datos grandes incluye sus índices internos. Se generó un pg_dump -Fc completo por historia y se midió sin conservar registros de hotel.

| Hab. | Entradas | Indicadores | Diario + configuración | Índices principales incluidos | Total PG de las cuatro relaciones | Volcado |
|---:|---:|---:|---:|---:|---:|---:|
|66|2,146|4,325|0,180|0,172|6,652|2,469|
|150|4,669|6,562|0,180|0,172|11,411|4,540|
|300|9,142|9,257|0,180|0,172|18,579|7,770|

Proyección por hotel y año en GB decimales, 365 cortes. JSON antes de compresión según las medianas de 2D.2. PG ajusta el TOAST de las 25 filas por la razón entre mediana JSON de 2D.2 y media JSON de los 24 cortes diarios. Las páginas restantes, índices y diario se proyectan linealmente por corte, la configuración una vez por base. El volcado se prorratea por 25 y supone conservar una copia completa. El tráfico suma recepción del lector y envío al histórico de preservación en 2D.2. No incluye el envío de prueba duplicado, la red interna del cálculo ni exportaciones.

| Hab. | JSON original | JSON de resultados | PostgreSQL | Un respaldo | Transferencia |
|---:|---:|---:|---:|---:|---:|
|66|0,140|0,513|0,086|0,036|0,240|
|150|0,320|0,718|0,146|0,066|0,548|
|300|0,638|0,966|0,235|0,113|1,086|

Espacio combinado con un respaldo, en GB, para una cartera homogénea. Cada celda muestra año 1 / 3 / 5. Costos sólo de espacio al cierre del año 5, USD/mes a 0,15/GB. No incluyen procesamiento ni servicios residentes.

| Hoteles | 66 hab. | 150 hab. | 300 hab. | USD/mes al año 5 para 66 / 150 / 300 |
|---:|---:|---:|---:|---:|
|1|0.122 / 0.367 / 0.611|0.212 / 0.636 / 1.060|0.349 / 1.046 / 1.744|0.09 / 0.16 / 0.26|
|10|1.223 / 3.667 / 6.111|2.120 / 6.359 / 10.599|3.488 / 10.463 / 17.437|0.92 / 1.59 / 2.62|
|50|6.113 / 18.335 / 30.557|10.601 / 31.797 / 52.994|17.439 / 52.313 / 87.186|4.58 / 7.95 / 13.08|
|100|12.227 / 36.670 / 61.114|21.202 / 63.595 / 105.988|34.878 / 104.625 / 174.373|9.17 / 15.90 / 26.16|

Ver economia.csv para las 36 combinaciones y un escenario de egreso facturable a USD 0,05/GB. Son extrapolaciones mecánicas de datos sintéticos repetitivos y compresibles. Los cortes avanzan sobre una población sin altas diarias. No se dimensionan con esto catálogos, WAL retenido, PITR, rotación de copias, restauración simultánea, espacio temporal, otras monedas, más indicadores ni costos fijos de bases por hotel. Para k copias completas sustituir respaldo por k × respaldo. No hay datos de facturación real de Railway.

## Recomendación única

Finalizar los ensayos locales de calibración. Evaluar únicamente una prueba temporal corta y condicionada en Railway, descrita en RAILWAY-2D3.md. Requiere nueva autorización y una estimación previa de viabilidad estadística con el límite de seis horas. Priorizar Planning en 300, con 150 como señal adversa para contrastar si hay capacidad autorizada. No seguir si el diseño no es capaz de acotar la cola. No contratar recursos duraderos, habilitar captura real ni cambiar el umbral.
