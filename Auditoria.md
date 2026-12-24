# Auditoría local · Xenia Executive 2G.3
DATOS SIMULADOS. Referencia inmutable 0fe75361db2ce127c7525ddac66cb9eb2cd2bc58 de marcesvetliza-ui/maran-pms. Verificación original de 130 entradas SHA256SUMS y SHA del ZIP 68c62ae4dcb7913ea8b129054d9bb07691cc33db932ab4344074bf99584d5876. Revisión de README, CONTINUAR, Auditoria_2F_1, propuesta A1, modelo y mapa B2 y estáticos G2. No se validó el PMS ni un despliegue. Versión final local identificada por SHA256SUMS, sin commit.

## Matriz antes y después

|Caso reproducido en la referencia|Riesgo|Cambio en copia y prueba posterior|
|---|---|---|
|D1 · G2/src/economia.js, abView. Al 7% el titular mostraba B +$99.200 con ambas rigideces.|Confundir aporte con permiso para vender.|G3/src/decision.js, evaluatePair y decide. Tres metas comunes, cada una obligatoria, preferida o inactiva. Separación de aporte, elegibilidad y cupo. Se conserva la diferencia y se excluye B por ADR si es obligatorio. Ver final.py, control.cjs y capturas.|
|D2 · adopt. Con diez salidas y 220 noches, al importar cero quedaba n=0 y fallaba el renderizado.|Perder el estado y la posibilidad de imprimir.|adoptSafe evalúa un borrador antes de asignar. Cero o cinco nuevas con desglose activo y diez salidas rechazan la copia. Sin desglose o sin costos se ignoran salidas para calcular. Se conservan las entradas al volver. El formulario sigue exigiendo números sintácticamente válidos.|
|D3 · G2/src/mesa.js, operating. Con $90.000 menos $100.000 y fijos y extra en cero indicaba cobertura desde 0.|Interpretar equilibrio aislado como negocio sostenible.|operating y periodPanel exponen intervalos completos de pérdida, equilibrio y ganancia por tramo. Cero es equilibrio y desde una se pierde $10.000 por noche. Enumeración en control.cjs.|
|D4 · deskGroup sugería julio para febrero sin consentimiento.|Prometer fechas no admitidas.|Fecha de inicio y radio entero simétrico en días. Sin permiso o con radio cero no hay otra fecha. También se restringió el selector heredado de grupos pequeños en extras.js.|
|D5 · Tres bases bajo los mismos filtros superiores.|Usar disponibilidad ficticia como compromiso o mezclar metas.|sim.js separa encabezados. F27/v1 observado, P1 de práctica y M1 de estructura con paneles, cupos y supuestos propios. No hay transferencia entre ellos. Se conservan por corte e intervalo en memoria.|

Los tres defectos principales y julio se reprodujeron. Evidencia previa en evidencias/antes.txt y antes.py. La base original no se distribuye de nuevo. Durante la preparación el entorno restringido no permitió iniciar Chromium. Se utilizó el navegador local con perfil temporal aislado. Un intento de probar el nuevo botón antes de reconstruir el HTML venció esperando rateCase. Se reconstruyó el artefacto y se repitieron ambos recorridos completos. No se relajaron las expectativas económicas.

## Cómo interpretar A/B
Ejercicio en ARS con IVA y descuentos aplicados. Se usan las prestaciones sintéticas valoradas. En febrero hay 1.773 vendibles, 1.208 firmes, 113 retenidas y 452 libres. Ingreso $127.535.000 sobre 1.204 valoradas. Las 112 estimadas y cuatro faltantes condicionan la lectura. Cada prueba de objetivo compara totales y denominadores antes de redondear. El precio mínimo de $112.000 es ADR del período. B vende a ese precio, pero no recupera la brecha previa.

A y B emplean costos variables ficticios de $30.000 por nueva noche. El modo agregado sustituye al desglose. El ingreso incremental neto de descuentos menos comisión contractual, cobranza, costo variable y escalón da la contribución. No afirma utilidad. La comisión se redondea al centavo sobre el porcentaje comisionable. El cruce teórico continuo se calcula como diferencia sin comisión de A dividida por su base comisionable. El redondeo comercial puede generar empates discretos.

|Comisión A|A menos B|
|---|---:|
|0%|+$2.180.000|
|6,69%|+$1.736|
|6,70%|−$1.520|
|7%|−$99.200|
|7% sobre la mitad|+$1.040.400|

A suma $32.560.000 y B $32.480.000 antes de comisión. A al 7% descuenta $2.279.200 y $6.600.000. B descuenta $8.700.000. Se probaron empate, base comisionable cero, costos y precios faltantes, ausencia de metas, ninguna elegible, ADR preferido y cupo imposible. La elegibilidad se refiere al filtro de metas. La última línea separa restricciones y disponibilidad. Un pedido mensual no distribuido queda solo en volumen. No hay recomendación automática. Un diferencial de contribución de nuevas ventas no compara globalmente bases con ajustes distintos.

Resumen de reunión, tarjeta, memoria, texto y papel usan decide. Las otras metas del simulador comercial permanecen identificadas como propias del escenario. La edición sin aplicar bloquea las acciones de la demo y limpia el papel. Los informes guardan supuestos de sesión y se pierden al recargar. El navegador o sistema puede imprimir por fuera del flujo previsto.

## Mesa
Se evalúa un pedido fijo de 30 × 3. Febrero 6–8 da 2/17/20 libres y cero habitaciones comunes. En la prueba de ±160 días consentidos, 13–15 julio ofrece 31/34/35 y 31 comunes. Se elige la ventana completa más próxima, con preferencia anterior en empate. No se optimiza por rentabilidad ni se comprueba aceptación final. El parcial máximo es 29. La fecha ingresada debe permitir tres noches dentro de D+1 a D+400. Las excepciones se ingresan una por línea, por ejemplo 2027-07-13 | 30 | 90.000. Cada día se limita la demanda a su cupo antes y después del pedido. La diferencia multiplicada por su aporte se descuenta una vez.

Con 25 alternativas por día se desplazan 24 + 21 + 20 = 65. Aporte en pesos = 10.800.000 − 756.000 − 2.700.000 − 350.000 − 5.850.000 = 1.144.000. Con 30 se desplazan 80 y quedan −206.000. Cambiar solo el 13 a 30 deja $694.000. Búsqueda entera del primer centavo no negativo con comisión redondeada sobre el lote. A $106.332,13 faltan $0,72, a $106.332,14 sobran $0,12 y al centavo siguiente sobran $0,95.

M1 compara margen por noches menos fijos y un cargo único si se excede el umbral. Base con 1.773 vendibles, margen $82.000 y fijos $110 millones. Ganancia 1.342–1.400, pérdida 1.401–1.414 y ganancia 1.415–1.773. P1 tiene 1.761 vendibles, día 8 cerrado y 9 parcial. Reparto por pesos y restos enteros con topes, ingreso entre noches distribuidas. Los pesos son relativos y no constituyen montos. No se reparten ingresos sin noches.

## Alcance de las verificaciones
- Originales copiados B1, G1 y G2 reconstruidos y comparados byte a byte antes de intervenir. Resultados en heredados.txt. La última demo contiene las funciones heredadas y se volvió a probar sobre ella. Para datos.py se crea un alias temporal con el nombre 2F_1, idéntico al HTML final.
- evidencias/final.txt incluye 250 controles, 500 escenarios con semilla 66027, 80 órdenes, 14.400 fechas y 4.042 movimientos. Rechazadas cinco alteraciones. Se reprodujeron 14 escenarios de consulta y seis alteraciones de planilla sin recálculo en Excel. G1 y G2 conservan sus propios controles, incluidos 200 presupuestos. Estas poblaciones se superponen y no deben sumarse.
- G3/control.cjs comprueba políticas, fechas, restricciones, cambios de base, copias, presupuestos y grupo. Para M1 se acumula directamente el resultado noche a noche, sin llamar al algoritmo de umbrales para generar el esperado. 540 configuraciones, 241.515 cantidades. Cero capacidad, tres signos de margen y saltos incluidos.
- Chromium 156.0.8078.79 con Playwright, modo sin conexión, contenido íntegro inyectado desde el HTML local, sin servidor. Dos recorridos por tamaño, 390×844, 768×1024, 1024×768 y 1440×1000. Toques emulados salvo escritorio. Se probaron copia, regreso, corte, edición pendiente, políticas, memoria, textos, grupo, presupuesto, equilibrio e impresión a PDF. Cero errores de página, solicitudes o desbordes horizontales globales registrados. No cubre todas las combinaciones táctiles ni Safari, la apertura desde Archivos de iPad o impresora física.
- No se corrieron ensayos de carga, no se leyó información hotelera y no se evaluaron completitud de fuentes reales ni cumplimiento operativo. Los resultados son de laboratorio.
