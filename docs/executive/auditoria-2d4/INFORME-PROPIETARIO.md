> Nota de publicación: el propietario autorizó subir esta entrega a `executive/etapa-2d4` después del cierre. El código ensayado sigue siendo `59a7b41b3239c37ef6ebb0684859e58198a40a66`; esta publicación documental no repite ni modifica las pruebas. El ZIP original se conserva intacto.

# Xenia Executive — Cierre experimental 2D.4

Fecha: 23 de diciembre de 2026. Ensayo Railway efectivamente ejecutado y terminado.

**Resultado: D para 66 habitaciones, por calibración insuficiente. Los perfiles de 150 y 300 habitaciones quedaron NO ENSAYADOS. El piloto sigue bloqueado.**

La hipótesis de infraestructura independiente está **parcialmente demostrada**: funcionaron la extracción, la preservación independiente y el cálculo desconectado. Su rendimiento operativo continúa pendiente de validación. El resultado no demuestra que Executive perjudique al PMS ni que otra contratación resuelva el problema.

## Qué se ejecutó

El propietario activó un workspace Hobby nuevo. Se crearon únicamente cuatro servicios privados en la región AMS: PMS sintético, PostgreSQL operativo sintético, Executive Worker y PostgreSQL histórico. Se usaron credenciales nuevas, bases efímeras, una réplica por servicio y techos de 2 vCPU y 2 GB de RAM por servicio. Esos límites no son recursos consumidos ni procesadores físicos exclusivos.

Se prepararon 66 habitaciones, 12 categorías y 847 reservas sintéticas. Se comprobaron 400 fechas y equivalencia exacta con Revenue en ese conjunto. Se conservaron dos entradas históricas y dos versiones del resultado de una de ellas. Se reconoció el duplicado y se pudo recalcular y preservar lo ya extraído con el acceso operativo temporalmente inhabilitado. Las huellas de las 13 tablas controladas permanecieron iguales.

Después se ejecutó una sola calibración: 300 pares de controles, 900 latencias por operación y brazo, nueve operaciones, 16.200 observaciones. Las cargas activas de Executive durante las operaciones, la simulación diaria y los perfiles superiores estaban condicionados a aprobar esa calibración; no se ejecutaron.

## Por qué se detuvo

Ninguna de las nueve operaciones cumplió todos los requisitos de calibración previamente fijados. Tres comparaciones entre controles sí tuvieron ambos límites superiores menores al 5%, pero eso no basta para aprobar el instrumento completo ni mide interferencia de Executive.

Planning dio un p95 de **46,80 y 46,87 ms** entre controles, una diferencia puntual de **+0,14%**. El intervalo ajustado fue de **−5,09% a +8,73%**. Como alcanza valores superiores al 5%, no podemos acreditar el margen exigido.

Los controles matemáticos positivos detectaron 0/9 aumentos del 2%, 0/9 del 5%, 2/9 del 10% y 6/9 del 20%. La mayor potencia condicional estimada para detectar un aumento del 5% fue del 53,2%, frente al objetivo del 80%. Son simulaciones sobre las latencias registradas, no degradaciones físicas introducidas en Railway.

| Operación | p95 primer control, ms | p95 segundo control, ms | Diferencia % | Intervalo ajustado % | Calibrada |
|---|---:|---:|---:|---|---|
| planning | 46.80 | 46.87 | 0.14 | -5.09 a 8.73 | No |
| lookup | 12.58 | 11.83 | -5.96 | -15.57 a 4.78 | No |
| availability | 4.10 | 3.91 | -4.62 | -22.10 a 10.92 | No |
| create | 21.27 | 22.03 | 3.56 | -5.51 a 14.88 | No |
| modify | 21.39 | 20.74 | -3.02 | -11.34 a 3.69 | No |
| checkIn | 36.66 | 35.31 | -3.66 | -10.09 a 4.19 | No |
| checkOut | 22.60 | 22.14 | -2.03 | -9.15 a 7.13 | No |
| cashRead | 4.78 | 4.49 | -5.90 | -19.58 a 15.45 | No |
| cashWrite | 3.54 | 3.05 | -13.79 | -30.76 a 12.19 | No |

**La columna «segundo control» no representa una captura activa.** Executive estuvo desplegado e inactivo durante ambos brazos. El intervalo corresponde a la variación entre controles.

Reservas y Caja también se incluyeron como sondas de almacenamiento y serialización. Check-in y check-out fueron escrituras de estado de laboratorio; no se probaron los circuitos HTTP completos de recepción. No hay una nueva medición causal del impacto de la extracción sobre Planning, reservas o Caja.

## Tiempo, recursos y gasto

El reloj económico comenzó con la contratación a las **21:18:07 UTC**. El ensayo terminó a las **21:58:00 UTC** y el proyecto fue eliminado a las **22:02:45 UTC**: **44 minutos y 38 segundos** desde el comienzo, muy por debajo de seis horas. No se esperó al apagado de respaldo previsto para el minuto 270.

Se registraron CPU, memoria y red por servicio. Los máximos de la tabla son máximos de muestras agregadas de un minuto, no picos instantáneos. Los consumos incluyen preparación, calentamiento, controles y análisis estadístico, no sólo capturas.

| Servicio | CPU acumulada, s | RAM media muestreada, MiB | Máximo de RAM muestreado, MiB | Máximo CPU media de 1 min, núcleos | Costo de recursos registrado, USD |
|---|---:|---:|---:|---:|---:|
| pms-synthetic | 278.23 | 317.29 | 739.62 | 1.205 | 0.003600 |
| executive-postgres-historical | 2.80 | 127.40 | 154.38 | 0.019 | 0.000566 |
| pms-postgres-synthetic | 68.99 | 145.73 | 167.89 | 0.270 | 0.001138 |
| executive-worker | 11.95 | 143.90 | 180.59 | 0.116 | 0.000675 |

La consulta detallada de costos cubre hasta la eliminación, **22:02:45 UTC**, fue recuperada posteriormente y aún puede consolidarse. Executive Worker más su PostgreSQL sumaban aproximadamente **USD 0.001241** de utilización en ese corte. No se atribuye el costo del PMS sintético ni la calibración completa a Executive.

- Plan Hobby: **USD 5 pagados**, comprobados en la factura del proveedor.
- Uso incluido: USD 5. La consulta redondeada registra USD 0,01 de utilización, cubiertos por el plan.
- Importe actual y proyectado de la factura: **USD 5**. No se suma otra vez el consumo incluido.
- Límite duro de cómputo del workspace nuevo: USD 10, leído de vuelta. No se cambiaron límites operativos.
- Sin volúmenes, buckets, respaldos persistentes, Agent ni contratación Pro.
- La liquidación final del uso todavía puede consolidarse. No se afirma una factura definitiva de consumo ni una cancelación que no se haya confirmado.

Las dos capturas funcionales no conservaron en la exportación todos los tiempos por fase. Por eso **no se informa una duración nueva verificable de conexión al origen ni del cálculo independiente**. Los brazos que habrían medido sistemáticamente esos tiempos quedaron sin ejecutar por la regla de parada. No se sustituyen por cifras de etapas anteriores ni por diferencias entre timestamps de almacenamiento.

## Dimensión económica futura

Las entradas originales midieron 535.106 bytes cada una. Un resultado JSON mide aproximadamente 1,627 MB. Las cuatro tablas propias, incluyendo índices, TOAST y metadatos, ocuparon **811.008 bytes** al final. La población sintética es fija y altamente compresible.

Una extrapolación puramente aritmética de dos entradas a 365 cortes da aproximadamente **0.195 GB de originales**, **0.594 GB de resultados JSON** y **0.148 GB de relaciones PostgreSQL** por año. No es una medición anual. No se generó ni restauró un respaldo remoto.

Modelo de espacio PostgreSQL más **una copia hipotética del mismo tamaño**, para hoteles iguales al conjunto sintético de 66 habitaciones:

| Hoteles | 1 año, GB | 3 años, GB | 5 años, GB |
|---:|---:|---:|---:|
| 1 | 0.296 | 0.888 | 1.480 |
| 10 | 2.960 | 8.881 | 14.801 |
| 25 | 7.400 | 22.201 | 37.002 |
| 50 | 14.801 | 44.403 | 74.004 |
| 100 | 29.602 | 88.805 | 148.009 |

Escenario orientativo de costo incremental mensual, con PostgreSQL histórico residente y worker programado que termina cada día. Se supone RAM histórica de 0,15/0,25/0,40 GB, CPU media de 0,0025/0,005/0,01 núcleos y worker de 1 GB/1 vCPU activo 60/120/240 segundos diarios. Incluye un modelo de almacenamiento al año cinco con una copia, escalado linealmente por habitaciones, no medido para 150/300.

| Habitaciones | RAM histórica supuesta, GB | Worker diario supuesto | Costo marginal modelado | Factura si tuviera un Hobby separado |
|---:|---:|---:|---:|---:|
| 66 | 0.15 | 60 s | USD 1.79 | USD 5.00 |
| 150 | 0.25 | 120 s | USD 3.15 | USD 5.00 |
| 300 | 0.40 | 240 s | USD 5.29 | USD 5.29 |

Se usan como referencia USD 10/GB-mes RAM, USD 20/vCPU-mes, USD 0,15/GB-mes de almacenamiento y USD 0,05/GB de salida. RAM/CPU/red concuerdan con los cocientes del medidor observado; el almacenamiento persistente no se consumió. El conector documental devolvió las páginas de tarifas como no disponibles, por lo que esos valores no se presentan como una cotización comercial íntegramente revalidada. Se excluyen impuestos adicionales, múltiples copias, PITR, mantenimiento y eventuales cambios de plan. Las cifras de 150/300 son supuestos, no dimensionamiento probado.

Para 10/25/50/100 hoteles iguales al caso de 66, suponiendo PostgreSQL histórico compartido de 1/2/4/8 GB, CPU media total de 0,025/0,0625/0,125/0,25 núcleos y worker secuencial de un minuto por hotel, el modelo al año cinco resulta aproximadamente USD 13/27/55/109 mensuales de utilización, antes de mínimos del plan, impuestos, redundancia y operación. Es una cuenta de planificación, no capacidad comercial acreditada. El ensayo no ejercitó concurrencia multihotel.

## Cierre y pendientes

Se exportaron y verificaron **320 registros**, sin fragmentos faltantes, antes de borrar el laboratorio. El manifiesto permite comprobar cada contenido. Los resultados estadísticos se regeneraron fuera de Railway; se conservaron todas las observaciones.

El proyecto y los cuatro servicios se eliminaron. El inventario posterior muestra **cero proyectos en el workspace experimental** y los dos proyectos preexistentes siguen en el workspace operativo. La credencial temporal de limpieza fue revocada y la lista de tokens del workspace quedó vacía. No se realizaron mutaciones sobre el workspace operativo ni conexiones a bases de hoteles.

**Pendiente del propietario:** cancelar la renovación de Hobby únicamente en `Xenia Executive Lab 2D4 → Billing → Active Plan → Cancel Plan` y confirmar el resultado. La API/conector disponibles no exponen esa operación. El borrado de servicios no cancela el plan. Mientras falte esta confirmación, el cierre económico no se declara completo.

Para una primera versión utilizable faltan rendimiento aceptado, autorización y continuidad definitivas entre servidores, conservación y recuperación permanentes, homologación real de Maran, integración de acceso a resultados y aceptación del propietario. Los fallos/interrupciones remotos, respaldos anuales y recorridos completos HTTP no quedaron certificados en esta prueba.

**Recomendación única:** auditar de forma independiente los datos y el evaluador ya entregados, especialmente el diseño de precisión y potencia del p95, antes de autorizar otra contratación o ensayo. Mantener captura/cálculo separados como propuesta funcional, sin habilitar el piloto. No iniciar otra ronda automáticamente ni relajar el 5%.
