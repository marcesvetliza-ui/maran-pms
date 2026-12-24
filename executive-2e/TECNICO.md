# Xenia Executive · Informe técnico 2E.1

## Origen y artefactos
Base exacta f4424d6fb5945671be2cfcb01b0e2cb3dae3d09a. Copia aislada, rama local executive/etapa-2e.1. La referencia final, inventario y diff se incluyen fuera del commit en el paquete. Solo se modifica executive-2e/. Ningún cambio en 2E original ni en el PMS. Las pruebas no requieren bases, asistentes ni proveedores. Los PNG originales de evidencia/ y DECISION.md pertenecen a 2E. Las nuevas capturas, pruebas y ejemplo están en revision/. El JSON de ejemplo y la conciliación usan centavos.

## Datos y motor
Semilla 66027. 36 cortes a las 06:00 de Argentina, del 25/11 al 31/12/2026 con hueco 18/12. Días civiles +1 a +400. Los 14.400 agregados de cuts son vectores ordenados por fields. amount y estimatedAmount pasan de pesos a centavos enteros. El formato local es incompatible con el lector de 2E. No mezclar HTML y JSON de versiones distintas. El cambio de unidad no reescribe 2E.

generate.mjs compila en memoria con esbuild las funciones de la base auditada aggregateDay y resolveNightlyRate de server/revenue/metrics.ts, classify de server/executive/capture-revenue.ts e isOperationalInventoryRoom. La importación de db queda sustituida por un módulo vacío que impide transacciones. Sin llamadas al adaptador SQL. Para el fixture original se conserva la valoración por noche guardada y prorrateo legacy para grupos. Se convierte el resultado de Revenue a centavos en el límite, sin alterar el motor. Las pruebas independientes comparan con bruto menos descuento en estas estadías de una noche. Los 21 casos de fixtures.mjs usan importes de prueba ya valorados y no certifican el cálculo de precios de una estadía real.

source contiene 16.323 versiones, id de reserva y unit de prestación persistentes, vigencia [since, until), fecha, cuarto, categoría, estado, clase, canal, grupo, evidencia de cero, bruto, descuento, calidad e importe. Un identificador puede llevar la fecha de creación de la llave, nunca se recalcula al mover la estancia. El registro events conserva 4.042 filas, incluidos dos apuntes para la reprogramación. Cinco altas del 18/12 para el 19 están documentadas en el registro fuente aunque no hay foto del 18. No se rellenó el corte.

inventory aporta físicas y habitaciones bloqueadas por noche de estadía en este escenario estable. physical y cap se leen por corte. Vendibles = físicas menos bloqueadas. Libres = vendibles menos firmes, provisionales y pendientes. Cohorte comercial solo firme. Grupo se cuenta dentro de los canales y no se vuelve a sumar. El generador original hacía depender el canal de la fecha incluso para F-101. Se conservó OTA para esa reserva y se distribuyeron grupos entre canales reales del ejemplo. Es una diferencia en las aperturas por canal, sin efecto en los totales económicos.

## Atribución previa
bridge.js usa el intervalo de movimientos (corte previo, corte actual] y estadía inclusiva. journal une por unidad y vigencia. En este origen hay como máximo una transición por reserva por día. Los dos apuntes de fecha comparten identidad de movimiento. Con secuencia explícita se procesa cada paso en orden, contando una vez cada transición. Las patas de varias noches de un mismo movimiento comparten clave. El panel cuenta reservas distintas, claves de movimiento distintas y suma del cambio de noches firmes dentro del período. Los subtotales de reservas no se suman entre causas.

Cada paso aporta el importe registrado de la noche firme dentro del período después menos antes. Una prestación fuera del universo no contribuye. La falta de tarifa no representa un precio de cero. Solo se comparan sumas registradas si ambos cortes tienen importe disponible. La diferencia de cada paso se asigna a una causa. El cambio de fecha F-101 incluye el precio documentado de la noche de destino y no se vuelve a contar como tarifa. Al atravesar el límite se cuenta solo la pata interior. Cambio tarifario separado exige igual prestación, fecha, categoría, clasificación y descuento. Una corrección administrativa requiere el movimiento explícito del ejemplo. No se deducen bajas, cambios tarifarios ni hechos intradiarios de agregados.

Para el caso combinado acreditado por un movimiento indivisible se informa el neto único y se enumeran campos. Un cambio comercial con cambio de calidad inseparable queda pendiente. Sin evidencia, la diferencia no se atribuye. Se comprueban montos y noches por separado. Ninguna prueba con expectativa exacta admite pendiente, desbalance ni reclasificación arbitraria. Las causas provienen del registro sintético autorizado, sin pretensión de clasificar eventos desconocidos de otros sistemas.

Importe = suma de firmes conocidas y estimadas. Valorada = valoradas / firmes. Conocida = conocidas / firmes. ADR = importe / firmes valoradas. RevPAR = importe / vendibles. Ocupación = firmes / vendibles. Ratios de totales y redondeo de presentación. Cero sin ventas da ingreso cero. Si todas las firmes carecen de tarifa, no hay importe, ADR ni RevPAR disponibles. Una comparación así no se concilia, aunque se identifiquen eventos. Bloqueo total da ratios sin denominador. Los ceros legítimos requieren motivo. ARS con IVA y descuentos aplicados, antes de comisiones. Sin extras, cobranzas, facturación efectiva, rentabilidad ni fondos.

## Reproducibilidad
Ejecutar en executive-2e/ de esta revisión. Para generar se necesita la base del repositorio y las dependencias originales instaladas. Se utilizó NODE_PATH apuntando a las dependencias locales existentes, sin instalar paquetes. Para revisar datos y escenarios basta Node. Para navegador se usó Python 3.12, Playwright y Chromium local en /usr/bin/chromium.

    node generate.mjs
    node build.mjs
    node check.mjs
    node cases.mjs
    node negative.mjs
    python3 verify.py
    python3 guia21.py

negative.mjs crea copias temporales solo en la carpeta de prueba. Para la línea de base se ejecutó con --before sobre los archivos originales. check.mjs deriva el diario, la ocupación, las clases, las sumas y el inventario sin invocar el generador ni el tablero. cases.mjs ejecuta la lógica real contra expectativas independientes, verifica la cadena de estados y 35 pares adyacentes sobre fechas comunes. Esto es control técnico interno. No se ofrece una comparación global recortada en la interfaz. Las 36 entradas y salidas del horizonte quedan fuera del pickup.

La reproducción determinista verificó hashes de datos y HTML en dos construcciones. Ver revision/determinismo.txt, generacion.txt, check.txt, negativos.txt, casos.txt, antes.txt y browser.txt. Los valores de casos.txt son variación, comercial, información, pendiente en centavos y noches. Se distinguen dos casos sin valoración y dos sin evidencia suficiente. Son ensayos esperados de no conciliación.

La primera ejecución de navegador encontró la restricción de socket local. Se habilitó exclusivamente el proceso de prueba local. Una comprobación detectó nombres inaccesibles en causas con el desplegable cerrado. Se agregaron nombres explícitos y se repitió la suite. Chromium de escritorio, 1440 × 1000, y vistas táctiles emuladas de 1024 × 768 y 768 × 1024. Se probó el HTML en memoria sin conexión y el documento por 127.0.0.1 antes de desconectar el navegador. file:// bloqueado por política. Sin Safari ni iPad físico. No se hicieron ensayos de rendimiento.

## Nota para una decisión futura
Revenue considera estados activos para inventario futuro. Executive separa la firmeza comercial. reserved sigue pendiente. Conservar estado original, versión de la clasificación y autorización, identificadores estables de reserva, noche, movimiento, orden y vigencia, límites de estadía y asignaciones, tarifa bruta y neta, moneda, descuento, procedencia, calidad y motivo codificado de cero. Conservar canal y grupo por separado, capacidad y bloqueos, zona, hora observada, generación y límites inclusivos o exclusivos. El prototipo empieza mañana. Un origen que incluya hoy debe declarar ese desplazamiento. No hay equivalencia automática entre horizontes.

Dictamen limitado al conjunto sintético. El límite vigente de degradación p95 sigue siendo inferior a 5% por operación. 66 habitaciones inconcluso. 150 y 300 sin ensayo en 2D.4. Sin integración, capturas reales, piloto ni comercialización. Aceptación pendiente del propietario.

Versiones de la ejecución local: Node 24.22.3, esbuild 0.25.12, React 18.3.1, Python 3.12.14, Playwright 1.62.0 y Chromium 156.0.8078.79. El navegador local se ejecutó en Linux. Para ver sin herramientas de desarrollo se requiere únicamente el HTML. El bundle de Git parte del commit público auditado, que debe existir en el repositorio de revisión.
