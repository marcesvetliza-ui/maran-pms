# Executive 2E | Informe técnico de la versión pública
## Trazabilidad y límites
La demostración se desarrolló en la base local 8d55e90c7d63965234dd4847985b6bdb59b1138b. La edición pública de executive/etapa-2e añade exclusivamente la carpeta executive-2e/ sobre el antecedente público 77f81d5d2a1c54c5498afa849ccbf1597ccc2a32. El código ensayado en 2D.4 fue 59a7b41b3239c37ef6ebb0684859e58198a40a66. La revisión offline 2D.4-R se conserva por separado. El HTML, los datos, las capturas, los PDF y las pruebas de 2E son idénticos a los locales. No se modificaron componentes del PMS.

## Producto y reproducción
Executive.html es la distribución autónoma, con CSS, JS, JSON y símbolos SVG en línea. No requiere herramientas de desarrollo. Política de contenido restrictiva sin conexiones, fuentes, imágenes remotas ni CDN. Los iconos Lucide se renderizan al construir. Licencia en LICENCIA-lucide.txt. La guía y alternativa de apertura están en GUIA.md. local.py sirve únicamente el documento en la interfaz de loopback con puerto libre. Sin credenciales, PMS, automatismos ni persistencia del filtro.

Para revisar desde el repositorio con las dependencias originales presentes y Node 24.22.3, en executive-2e ejecutar en orden

    node generate.mjs
    node build.mjs
    node check.mjs

Para verificar la distribución independiente basta el último comando con datos.json y Executive.html. Para repetir las interacciones y generar las capturas se usó Python 3.12 con Playwright y Chromium local en /usr/bin/chromium. La reconstrucción de PDFs usa ReportLab, Pillow y DejaVu Sans del sistema. Python se requiere solo para esas tareas o el servidor alternativo.

    python3 verify.py
    python3 informes.py

## Origen y contrato del ejemplo
generate.mjs construye en memoria con esbuild un módulo de cálculo. Expone internamente aggregateDay de server/revenue/metrics.ts y classify de server/executive/capture-revenue.ts sin escribir los archivos ni abrir el módulo real de base. Sustituye el import de db por un objeto vacío, con transacción que falla si se intenta invocar. Se ejecutan aggregateDay, resolveNightlyRate, shared/nightlyReportPrices.ts e isOperationalInventoryRoom sobre datos inventados. La extracción SQL de computeRevenueBoard, sus asignaciones sobre el esquema real y la cadena de adaptadores conectados quedan sin probar. La disponibilidad de la maqueta deriva de plazas explícitas y bloqueos sintéticos sin solapamiento. No es un segundo motor operativo.

Semilla 66027, secuencia aritmética reproducible por índice de noche y habitación. 66 habitaciones operativas, estancias de una noche. Se varían ocupación por día de semana, horizonte, componente sinusoidal y semilla, con casos fijos de febrero. Se generan altas por antelación, cancelaciones fechadas, traslado, cambio de noche, cambio individual de tarifa, venta directa, OTA, agencia y grupos. Los grupos son cuatro reservas vinculadas por marca de origen cuando existen, sin bloque comercial adicional. No hay nombres, PII ni facturas. El registro de eventos es sintético y explícito. No cubre reconstrucción general ni movimientos ocultos entre cortes.

datos.json contiene fields como orden de columnas, cuts por fecha civil de Argentina y events con día del evento, estadía, acción, identificador sintético y evidencia adicional si corresponde. Desde el 25/11 hasta el 31/12/2026, 06:00 UTC−3, 36 cortes válidos y ausencia el 18/12. Posición cero es el día siguiente al corte, posición 399 es el día +400. events abarca todas las estadías. El intervalo entre observaciones usa inicio excluido y fin incluido. Cada pantalla recibe los mismos datos. Las fechas civiles se manejan como enteros sin corrimiento por huso del dispositivo.

## Criterios de lectura
- Vendibles = físicas − bloqueadas. Libres = vendibles − firmes − provisionales − pendientes. Clasificación de demostración, confirmed firme, tentative provisional y reserved pendiente. Los indicadores comerciales cuentan exclusivamente firmes. Una noche de grupo no se suma nuevamente. Los bloqueos se eligen fuera del conjunto de habitaciones utilizadas y se verifican durante la generación.
- Importes inventados en ARS con IVA supuesto incluido, descuentos ya aplicados, previos a comisiones. Sin extras. Se utiliza nightly_v1 para los conocidos y prorrateo legacy de total para grupos estimados. La cortesía del ejemplo está marcada y se distingue del descuento del 100%. Ambos cuentan para ADR. La tarifa desconocida excluye esa noche del denominador valorado y su importe de la suma. El acumulado queda parcial. Si no hay valores se muestra —. La interfaz no interpreta ingresos como cobros ni anticipa ventas adicionales.
- app.js agrega totales, divide una sola vez y redondea al mostrar. Ocupación = firmes / vendibles. Cobertura = valoradas / firmes. ADR = suma conocida y estimada / valoradas. RevPAR = esa suma / vendibles. Sin denominador se muestra —. Pickup y diferencias usan las mismas fechas inclusivas, tasa de ocupación en puntos. Si un horizonte no cubre el período no hay total comparable. El hueco corta el gráfico. Se ofrecen alternativas manuales. Sin reconstrucción implícita.
- Prioridad ilustrativa por fecha, mayor puntaje primero y desempate cronológico. Baja ocupación si es inferior a 65% hasta 15 días, 40% hasta 60, después 25%. Puntaje 55 más brecha en puntos. Aceleración con ocho noches netas o más y al menos una por día entre cortes, 65 más incremento. Tres o más anulaciones explícitas, 80 más bajas. Desde una desconocida, 65 más faltantes. Ninguna regla modifica el PMS. La tarifa comparable cambia sobre la misma noche, ID y habitación, con igual descuento. No se atribuye el movimiento global del ADR a esa tarifa.

## Evidencia
check.mjs comprobó las 14.400 filas, el JSON incrustado y 13.964 coincidencias entre fechas de cortes adyacentes contra los movimientos firmes. verify.py recorrió las tres pantallas, curvas, tabla, fechas, cuatro intervalos y otro corte, hueco, selección explícita, cinco accesos rápidos, mes, rango de 400, cuatro señales y detalle, movimientos, cortesías, descuento, desconocidos y bloqueo total. Los resultados y ejemplo están en evidencia/. Las capturas PNG de página completa nombran el ancho del viewport. Se revisaron escritorio 1440 × 1000 y emulación táctil de iPad 1024 × 768 y 768 × 1024. No se comprobó Safari ni iPad físico.

Durante revisión se corrigieron glifos y la escala que fallaba en el hueco. Se agregó una aserción sobre el SVG y sus dos trazos. El contenedor inicial restringió Chromium y el navegador administrado bloqueó file:// antes de cargar el documento. Se comprobó el HTML íntegro en memoria sin red y, por separado, una petición local al servidor de prueba antes de desactivar la red en cada sesión. Cero solicitudes adicionales observadas. La apertura directa por doble clic depende de la política del dispositivo. No se hicieron afirmaciones de rendimiento ni se ejecutaron suites de carga o de integración del PMS.

## Pendientes
Validar la utilidad del tablero con el propietario. Antes de consumir datos reales faltan autorización de definiciones, continuidad e identidad por origen, permisos, tratamiento de divisas y fiscalidad real, conciliación de asignaciones y grupos, control del impacto operativo, respaldos y recuperación aislada con revocaciones. Esta entrega no captura historia real ni autoriza el piloto.
