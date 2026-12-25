# Decisión de producto y rendimiento
## 1   /   Qué sigue vigente
Hechos. En 2D.4, 66 habitaciones quedó D por calibración. El segundo brazo también era control. Los perfiles de 150 y 300 no se ensayaron. 2D.4-R revisó el instrumento offline. En 2D.2, Planning de 300 pasó aproximadamente de 179 a 215 ms durante extracción. Es una señal para investigar, sin atribución causal demostrada. El piloto sigue bloqueado.

El requisito es que el límite superior ajustado de la degradación del p95 sea estrictamente inferior a 5% por operación. Una consulta cronometrada desde el cliente incluye red y esperas. La operación de servidor incluye pool, autorización, lógica, SQL, serialización y respuesta. Recepción percibe además transporte, renderizado y el tiempo hasta poder continuar. Hay que medir los tres planos por separado, con correlación por solicitud y sin sumar percentiles.

## Hipótesis que no se adopta
Tomar el mayor entre 5% del p95 de control y una tolerancia fija reduce exigencia donde la base es corta. Ejemplos redondeados de sondas de control de 2D.4, en milisegundos. Son magnitudes de referencia, sin recalificar resultados.

Planning 46,80 admitiría 10 ms (21%). Disponibilidad 4,10 admitiría 10 ms (244%). Crear y modificar reservas, cerca de 21,3 cada una, admitirían 10 ms (47%). En la búsqueda de reservas no se propuso margen fijo.

Caja lectura 4,78 admitiría 5 ms (105%) y escritura 3,54 admitiría 5 ms (141%). Check-in 36,66 admitiría 15 ms (41%) y check-out 22,60 admitiría 15 ms (66%). El fijo domina por debajo de 200, 100 y 300 ms respectivamente. Permitir duplicar una llamada frecuente puede multiplicar colas bajo concurrencia.

## Recomendación
Mantener el 5%. Como guardas adicionales sujetas a aprobación, exigir también que el p95 visible completo respete un presupuesto absoluto por recorrido fijado con Recepción antes de medir, p99 relativo inferior a +10%, caudal al menos 95% del control a igual concurrencia, sin nuevos errores, timeouts ni bloqueos impeditivos, sin pérdidas ni diferencias de integridad. Registrar máximos, tiempo de espera, operaciones expuestas y duración de la captura diaria. Una media diaria no descarta picos.

Fuentes en docs/executive, auditoria-2d4/evidencia/66-calibration-original-report.json y auditoria-2d4-r/README.md. Sin ensayos nuevos.
---
# Un ensayo futuro con parada obligatoria
## 2   /   Propuesta sin autorización de ejecución
Una sola prueba dirigida de Planning en una maqueta de escala Maran de 66 habitaciones, con datos inventados. Buscar primero si la extracción mínima interfiere en el recorrido más sospechoso. No certificaría Caja, reservas ni todas las operaciones. El intento completo de nueve operaciones y seis escenarios carece de viabilidad demostrada en seis horas. No contratar recursos para repetirlo.

Tope de una jornada técnica, seis horas de ventana total, cero compra nueva y una única ejecución si ya existe un entorno sintético autorizado y aislado. Si falta instrumentación, presupuesto de latencia visible acordado o aislamiento, no iniciar. Separar cuatro servicios, restringir permisos, congelar población, versión y fecha civil. Carga de fondo reproducible de tres operadores de recepción con la misma secuencia de reservas y Caja en ambos brazos. Registrar GC, planes, bloqueos, CPU, E/S y errores.

## Diseño previo
Doce ciclos de calentamiento por condición. Tope de 1.008 pares control/control y 1.278 control/extracción, tres ciclos por brazo. Referencia de dimensionamiento marginal de 2D.4-R, grupos de tres pares, Planning 1.008 y 1.275, redondeado a múltiplos de 18. Son previsiones sobre sondas antiguas, sin promesa de 80% de potencia para HTTP. Cada ciclo activo tiene una captura sintética única. Emparejar instantáneas de partida y randomizar AB/BA balanceado por bloques con semilla registrada. Evitar arrastre entre ciclos y medir la cola posterior al cierre.

Marcar conexión, lectura, desconexión efectiva, transferencia, preservación, cálculo e inserción. Lanzar Planning con disparo prefijado al inicio de lectura. Usar las cotas de reloj de 2D.4-R para exigir inicio ciertamente dentro de extracción. Conservar todos los registros y declarar exposición insuficiente si falla una coincidencia requerida. No seleccionar a posteriori solo solicitudes lentas. Distinguir SQL, servidor HTTP y acción visible hasta grilla utilizable.

## Cómo decidir
Remuestreo emparejado de grupos consecutivos de tres, 400.000 réplicas, intervalos simultáneos 95% con Bonferroni para los tres planos, adicionales y controles predeclarados dentro de su familia. Parar si los controles fallan estabilidad, deriva, independencia efectiva o potencia marginal 80% para detectar +5% y demostrar no inferioridad bajo efecto nulo. Mantener las guardas del protocolo 2D.4-R. Parar también ante incidente, pérdida de integridad, límite horario o tamaño máximo. Sin extensión.

Solo continuar la evaluación de Planning si todos los superiores quedan bajo 5% y pasan las guardas. Inferior de al menos 5% acredita interferencia relevante para ese plano. Si cruza el margen, faltan datos o fallan controles, es inconcluso. Un fallo funcional detiene por seguridad. No habilita piloto.
---
# Historia comercial y respaldos
## 3   /   Qué se puede reconstruir
Hechos de código, sin inspeccionar copias. server/maran-offsite/schedule-policy.mjs define, si está habilitado, ventanas a las 03 y 15 de Argentina/Córdoba de una hora. No prueba que corran. Límites automáticos de 256 MiB para base origen, 48 MiB para volcado, 64 MiB totales. Los 128 MiB de server/xenia-pms/recovery.ts corresponden al archivo de base de otro recuperador. Ninguno asegura restaurabilidad.

runner.mjs, líneas 108 a 143, abre lectura repetible, exporta snapshot y registra transaction_timestamp como referencia. source.mjs, líneas 139 a 142, pasa ese snapshot a pg_dump. El inicio de transacción aproxima el corte y puede preceder al establecimiento de la vista consistente. Archivos y base carecen de atomicidad conjunta. Registrar ventana de observación por reloj de origen antes y después de fijar la vista, zona, UTC, incertidumbre, inicio, fin y publicación separados. Si falta evidencia conservar la incertidumbre. La fecha del archivo no prueba el corte.

## Tres vías
Extracción mínima directa como primera opción, condicionada a impacto aceptable. Una lectura repetible con lista permitida, permiso revocable y tiempo limitado. Cerrar conexión y calcular en historia propia. Reduce transferencia y exposición. Aún consume conexiones y E/S del origen. Conservar habitaciones y categorías vigentes, actividad y bloqueos, reservas solapadas y asignaciones, estados, noches y precios, moneda, descuentos, evidencia mínima de gratuidad, vínculos y acuerdos de grupo, cargos pertinentes y versiones para las 400 fechas. Probar contra Revenue.

Alternativa si falla el presupuesto operativo de lectura y existe una copia compatible. Restaurar exclusivamente un respaldo ya completado en un destino aislado sin red saliente, arranque PMS, tareas ni autoridad heredada. Extraer solo columnas necesarias y borrar entorno, temporales y claves con evidencia. Exige acceso excepcional a datos personales, espacio, descifrado, compatibilidad de esquema, tiempo de restauración y auditoría. Verificar retención, hora, cobertura, permisos y consistencia con casos sintéticos antes de considerarlo. Sin cambios al respaldo ni competencia con recuperación. Reconstruye como máximo el estado visible en ese corte. Sin registros intermedios no prueba estados anteriores ni movimientos intradiarios.

Réplica de lectura separa consultas, suma WAL, retención, demora, tráfico y operación permanente. Verificar posición reproducida y hora correspondiente. No ofrece por sí sola historia diaria. Postergar salvo necesidad medida.

## Continuidad
Clave única por cliente, hotel, instalación, conjunto, generación, corte y versión. Mismo contenido es idempotente. Diferencia requiere revisión explícita. Tras restaurar el PMS congelar origen y exigir nueva continuidad autorizada. Registrar cortes esperados y fallidos, hueco sin filas, nulo desconocido y cero válido por separado. Conservar original, procedencia reconstruida, cobertura y versiones sin sobrescribir.
