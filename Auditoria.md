# 2G.4 · Auditoría de negociación · DATOS SIMULADOS

## Referencia y reproducción

Repositorio marcesvetliza-ui/maran-pms, referencia 868212e0fa7334f8f0308ef9348c739f9ce8b7a2 de executive/etapa-2g3. Consulta de lectura del manifiesto de ese SHA. Coincidió el identificador del archivo SHA256SUMS local con el de GitHub, bf3f30f832c80a8707480f2f86990fbc7f8fda50. Se usó el ZIP local de 71 archivos, SHA-256 c891fed7df7ab71bdf6dc36e42967adc8f627d5dfd224ee70cc2c9a75e5d3c21. Se comprobaron las 70 huellas antes y después. No se cotejaron todos los objetos Git. G4 conserva los mismos datos sintéticos, SHA-256 9a63635ba6ad697158106bb9d8f1fad440dca62f893728765242a10a47ff2ab9.

Se inspeccionó y ejecutó repetir.sh en copia de la entrega original. La salida coincide en los controles de referencia, incluida la reconstrucción A2. Ver logs/original.txt. Los dos fallos A2 se reprodujeron con antes.py y están en logs/antes.txt. La primera ejecución del auxiliar asumía creado el directorio de destino. Se corrigió la preparación antes de inyectar el fallo específico del 30. A21/Informe.md describe el nuevo recorrido.

## Decisión y límites

|2G.3|2G.4|
|---|---|
|G3/src/mesa.js mostraba 30 y el mayor parcial hasta 29. La comparación era válida para esas cantidades.|G4/src/mesa.js, ofertas, compara el rechazo y cada entero elegible con capacidad. Pedido completo como valor inicial. Mínimo, máximo y múltiplo absoluto si el cliente admite parciales.|
|Otra fecha por cercanía.|Ventana admisible de mayor aporte y otra fecha viable más cercana. Radio continuo ± días aceptado expresamente, por defecto cero. Dentro de las 400 fechas se usan solo ventanas completas de tres noches.|
|No se comparaba el costo de avanzar una unidad en el óptimo.|Se informa la variación de una habitación las tres noches, con comisión, costo variable, refuerzo y desplazamiento. El escalón se expone si ambas cantidades limítrofes están admitidas y caben.|
|A/B tenía informe de reunión.|exportLot alimenta informe específico, texto, memoria y el informe general tras aplicar el grupo. El grupo es un ejercicio independiente. El encabezado de estadías del informe general corresponde a la base observada. El grupo conserva sus propias fechas.|
|Comisión de A al 7% con ADR obligatorio o preferido.|Se retuvo el evaluador de 2G.3. B aporta $99.200 más. Solo A es elegible si ADR es obligatorio. Con ADR preferido ambas pasan, B resigna $4.894,91 de ADR y el cupo sigue pendiente.|

El ejercicio de 30 × 3 está en Mesa de decisión. La pestaña Grupos conserva el ejercicio comercial anterior, que usa ingresos. Los supuestos del ejemplo de julio se cargan desde un botón que reemplaza la práctica de grupo actual. No se transfieren a A/B ni al inventario. Oferta uniforme y demanda alternativa independiente por día, con sustituciones por fecha en el formulario. La ventana aceptada es un rango continuo de inicios. No se modelan fechas sueltas excluidas, probabilidades de aceptación, negociación de tarifas por tamaño o mudanzas con costo específico. Los cupos provienen del inventario sintético con categorías de la demo. La continuidad usa la intersección de identificadores de cuarto. Si la evidencia diaria falta, no se incluye ese pedido. Sin opción positiva se prioriza el rechazo. Entre aportes positivos iguales se prefiere cercanía, luego fecha anterior y cantidad menor.

## Control independiente, en centavos

Para cada fecha con q libres y demanda alternativa d, sin grupo caben min(q,d) ventas. Con k habitaciones del grupo caben min(q−k,d). El verificador G4/grupos.cjs calcula ambos importes por separado, incorpora el ingreso del grupo menos su costo y resta una vez la comisión sobre el lote y el refuerzo. El motor groupMargin resta la contribución desplazada directamente. Ambos métodos coinciden.

Referencia de julio con 31/34/35 libres, 31 comunes y $90.000 por alternativa. Cada habitación-noche aporta $81.600 tras la comisión del 7% y costo de $30.000. Para diez por noche, 30 × $81.600 menos 5 × $90.000 da $1.998.000. Para 30 por noche, 90 × $81.600 menos 65 × $90.000 menos $350.000 da $1.144.000. El primer centavo que cubre el pedido completo es $106.332,14. Un centavo por debajo deja −$0,72, al piso +$0,12 y uno por encima +$0,95.

|Habitaciones por noche|Aporte con demanda 25|Aporte con demanda 30|
|---:|---:|---:|
|0|$0|$0|
|5|$1.224.000|$774.000|
|10|$1.998.000|$648.000|
|26|$1.594.800|$244.800|
|27|$1.219.600|−$130.400|
|29|$1.169.200|−$180.800|
|30|$1.144.000|−$206.000|

logs/grupos.csv incluye las 62 filas de referencia, con punto y coma y moneda en centavos. Se contrastaron además 6 precios × 3 refuerzos × 3 comisiones × 4 demandas × 31 cantidades. En conjunto, 6.758 contrastes del nuevo cálculo. El primer oráculo perdió un centavo en una frontera extrema con comisión de 99,99% y 21 noches. Se conserva logs/fallo-ref.txt. El producto entero intermedio del oráculo superaba la precisión de Number. El verificador separa ahora cociente y resto antes de multiplicar. Decimal con redondeo de mitad hacia arriba confirmó que 119999999762 centavos × 21 menos comisión y 252000000 centavos de costo da exactamente cero. El motor utiliza BigInt para esa operación. No se cambió el resultado esperado ni se flexibilizó el piso.

## Pruebas y limitaciones

- logs/final.txt contiene el control heredado del HTML reconstruido, 250 comprobaciones, 500 escenarios, 80 órdenes, 14.400 fechas, 4.042 movimientos, cinco alteraciones rechazadas, 14 casos de consulta y seis mutaciones de planilla sin recálculo Excel, 200 presupuestos y 540 configuraciones con 241.515 cantidades. No sumar poblaciones superpuestas.
- Chromium local sin conexión por Playwright. El entorno restringido impidió el primer arranque. Se ejecutó en perfil efímero autorizado para navegación local usando set_content sobre el HTML íntegro. No se requirió servidor. Se probaron 390×844, 768×1024, 1024×768 y 1440×1000. Interacción táctil emulada en los tres primeros. Cero solicitudes, errores de página o desbordes globales en los recorridos registrados.
- comercial.py y final.py cubren navegación, cambio de fechas, descarte, edición pendiente, memoria, texto, regreso, comisión, copia e impresión. Se verificaron los PDF de A/B y grupo de una página en cada ancho. Incluyen las cifras de control. No se acreditan Safari en iPad físico, apertura desde el gestor de archivos ni impresora física. El prototipo no guarda memoria después de recargar.
- Trabajo local exclusivamente sintético. No se ejecutaron PMS, bases ni cargas. Sigue pendiente degradación p95 inferior al 5% por operación. 66 habitaciones inconcluso en 2D.4 y 150/300 sin ensayar. Sin autorización de piloto.
