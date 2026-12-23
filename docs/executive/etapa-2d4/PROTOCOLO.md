# 2D.4 — protocolo previo del ensayo sintético

Esta preparación no ejecuta Railway, no activa hoteles ni demuestra rendimiento.
El archivo normativo es `server/executive/d4-protocol.json`. Se registra su hash
antes de medir. Si cambia después, se identifica una revisión; no se reutilizan
resultados anteriores como si pertenecieran al nuevo protocolo.

Se ensaya primero 66 habitaciones, después 150 y 300, con semilla 78123, corte
civil 2027-03-01 y horizonte de 400 fechas. No se simula que transcurrieron días
reales. La hora real de observación permanece separada del calendario artificial.

## Unidad y orden

Un bloque contiene dos brazos emparejados con el mismo orden y universo: control
y condición de Executive. Su orden se aleatoriza reproduciblemente. Cada brazo
incluye tres ciclos con las nueve operaciones, también rotadas por semilla.
La unidad de remuestreo principal es un grupo consecutivo de tres bloques
emparejados; no se consideran independientes las operaciones de un mismo brazo.

Después del oráculo económico se reinicia una sola vez el proceso de sondas del
PMS y se realizan doce ciclos de calentamiento. No se reinicia durante medidas.
Las llamadas incluyen almacenamiento y serialización, sin acreditar el circuito
HTTP completo. Check-in/out son cambios de estado. Las reservas artificiales de
escritura usan intervalos distintos fuera del horizonte y se revierten; se evita
que la aleatorización genere conflictos artificiales en el propio preparador.

## Calibración y aceptación

Se fijan 300 pares y tres observaciones por operación y brazo: 900 latencias por
operación. No se amplía el tamaño por resultados desfavorables. Se estima p95 con
rango más próximo, bootstrap emparejado por grupos y 400.000 remuestreos con
semilla fija. Se informa sensibilidad con grupos individuales, sin elegir después
la que resulte más favorable.

Los intervalos bilaterales tienen confianza simultánea del 95% mediante
Bonferroni dentro de cada familia predefinida: 27 calibraciones y 162 contrastes
operación/condición. No se afirma cobertura conjunta del 95% entre ambas familias.
El bootstrap no garantiza cobertura exacta en muestras finitas. Se publican las
dependencias, deriva, potencia condicional y restricciones de la aproximación.

La calibración exige que el control contra control incluya cero, que ambas
estimaciones superiores sean estrictamente menores a 5%, que la potencia
condicional estimada sea al menos 80% para detectar +5% y para demostrar no
inferioridad con efecto cero, y que cumpla los límites previos de dependencia y
deriva del JSON. Los efectos 0%, 2%, 5%, 10% y 20% se introducen matemáticamente
en las latencias originales; no representan inyección física de demoras.

Si alguna operación requerida no calibra, se detiene el rendimiento. Se conserva
el resultado D del perfil iniciado y NO ENSAYADO para los siguientes. No se
considera ruido al resultado desfavorable ni evidencia favorable al inconcluso.

Una condición acredita no inferioridad sólo si el límite superior ajustado queda
por debajo del 5%, incluyendo la sensibilidad. Un aumento puntual menor al 5%
no basta. El 5% exacto no se acepta. No se excluyen latencias extremas; un error,
brazo incompleto o timeout se conserva e invalida el perfil para aceptación.

## Condiciones y coincidencia

Se separan inactividad, extracción, preservación, cálculo, ciclo completo y
período posterior al cierre. La preservación reutiliza una observación ya
extraída con su hora original y propósito `synthetic-benchmark`. El cálculo sólo
recibe credenciales históricas. La condición inactiva no acredita ausencia
física del servicio: compara el PMS sin trabajo de Executive con éste desplegado
sin captura, y se documenta esa equivalencia.

El disparador de la operación no pausa la extracción para fabricar coincidencia.
Se conservan las horas reales, fases y estimación del desfase de relojes mediante
RTT. Se debe calcular por separado coincidencia cierta, posible y ausente,
considerando su incertidumbre y la resolución de los relojes. Un evento de fase
no prueba que toda la operación coincidió; tampoco se presenta un contraste
global como demostración específica de cada coincidencia breve.

Además se ejecutan doce pares de ventanas por régimen diario: 1.800 operaciones
en doce horas o concentradas en dos, llegadas Poisson por semilla y ventanas de
cuatro segundos. La muestra breve puede contener pocas o ninguna operación;
no permite certificar un p95 diario. No reemplaza el estrés ni diluye su impacto.

## Recursos y detención

El límite facturable es seis horas desde contratación o primer recurso, lo
primero. Cargas hasta minuto 240; supervisor independiente solicita eliminación
desde minuto 270; objetivo de inventario vacío antes de 330 y absoluto 360.
Cada perfil dispone como máximo de 50 minutos, calibración hasta 20. No se inicia
un perfil sin esa reserva. Un timeout o calibración insuficiente termina la
investigación de rendimiento; no abre otra ronda automáticamente.

Se registran CPU/RSS del cliente, event loop, GC, tiempos SQL, cierres, bytes y
estadísticas PostgreSQL. Las esperas se muestrean cada 25 ms en ambos brazos;
pueden omitirse esperas breves. El tiempo SQL del cliente no se atribuye íntegro
al servidor. CPU/memoria facturada de cada servicio se obtendrán del proveedor;
las métricas que no exponga se identificarán como no medidas. La supervisión y
sus consultas forman parte de la instrumentación del laboratorio.

Las comprobaciones de interrupción y regresiones locales se diferencian de las
que lleguen a repetirse efectivamente en Railway. La ausencia de recuperación
permanente y recorridos HTTP completos limita cualquier conclusión para hoteles.
Ni un resultado A sintético ni el almacenamiento efímero habilitan el piloto.

## Evidencia

Cada par se conserva antes de continuar, en fragmentos comprimidos con secuencia,
identidad de ejecución y SHA-256. `d4-export.mjs` verifica y reconstruye los
fragmentos; rechaza faltantes o modificaciones. Entradas históricas repetidas se
factorizan por contenido sin perder la metadata de cada captura ni su hash.
Debe exportarse fuera de Railway progresivamente antes de eliminar el proyecto.
Los logs del proveedor no se consideran un respaldo permanente.
