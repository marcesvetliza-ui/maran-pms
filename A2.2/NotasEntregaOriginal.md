# Estado de entrega · 2G.5 y A2.2
Trabajo local cerrado para revisión. Solo datos simulados. No continuar automáticamente. Sin publicación, PMS, cambios de rama, infraestructura, integración, piloto o recalificación de 2D.4. En 66 habitaciones el resultado sigue inconcluso. 150 y 300 no fueron ensayados en 2D.4.

## Procedencia y orden
marcesvetliza-ui/maran-pms · executive/etapa-2g4 · 3b04363d9b4022477796e1ebba769c2e087ce70a. Anterior informado 868212e0fa7334f8f0308ef9348c739f9ce8b7a2. SHA256SUMS leído en el commit obligatorio, objeto 5915b19027527f806f9b5b6d6629866e7cab8bd9. base.zip reconstruido localmente en orden part00, part01, part02, SHA-256 735755bda19e9806edeb684f98e31feb636984ed2c13a787be39bebebc0b6a79. Coinciden las 80 entradas del manifiesto original, logs/origen.txt. No se usó el ZIP automático ni se auditó todo Git. Sin diferencias de contenido detectadas. La referencia se incluye separada y sin editar.

Primero se revisó y reprodujo repetir.sh original en copia. logs/original.txt omite la ruta temporal inicial. Después se escribieron regresion.py y regresion.cjs y se probaron antes de cambiar A21 y G4. logs/antes-B.txt y antes-OB.txt registran 18 controles rojos por ejecución. Dos eran rechazos con diagnóstico distinto ante un puntero corrupto. La pérdida y el puntero viejo sí permitían aceptar historia incorrecta. logs/antesG.txt incluye la variante mixta. La corrección conserva los casos originales y agrega controles de límites. El arnés A22/pruebas.py registra expresamente los destinos autorizados. Ninguna validación esencial histórica usa assert.

## Repetir en una extracción nueva
Entorno Linux con las herramientas de logs/versiones.txt, sin descargas. Desde la raíz en directorio privado. Los ensayos generan subcarpetas descartables dentro de esa extracción. Primer comando para retomar la verificación:

    sha256sum -c SHA256SUMS
    sh repetir.sh > verificacion.txt 2>&1
    cmp verificacion.txt logs/final.txt

El script compara A22 normal y optimizado contra sus evidencias y entre sí, reconstruye HTML, verifica las regresiones económicas, las pruebas heredadas y el CSV de julio. El alias 2F_1 del HTML solo existe en la copia de ensayo para el lector heredado. No se afirma recálculo en Excel. Para reproducir el antes en otra carpeta vacía desde la raíz:

    mkdir previo
    unzip -q base.zip -d previo
    (cd previo && sha256sum -c SHA256SUMS && sh repetir.sh)
    python3 -B regresion.py previo/A21
    python3 -OB regresion.py previo/A21
    node regresion.cjs previo/G4

Los últimos tres comandos deben fallar sobre la referencia. Ejecutarlos por separado. Para revisar cada parche abrir otra extracción independiente de base.zip y ejecutar desde su raíz patch -p1 < ../A22.patch o patch -p1 < ../G5.patch. Preservan los nombres A21 y G4 del destino original. Comparar con A22 y G5 de la entrega. logs/parches.txt acredita ambos cotejos. Los parches contienen fuentes y pruebas de cada frente. Los informes, empaquetado, HTML regenerado y la sonda opcional de apertura se entregan aparte.

## Resultados de desarrollo
Matriz.csv cruza los nueve hallazgos con pruebas. Historia.md detalla la recuperación. logs/A22-B.txt, logs/A22-OB.txt y logs/e.txt guardan el detalle. logs/final.txt incluye 250 controles, 500 escenarios, 200 presupuestos, 540 configuraciones sobre 241.515 cantidades, 14.400 fechas y 4.042 movimientos. No sumar poblaciones superpuestas. G5/grupos.cjs conserva el contraste de 6.758 alternativas por cálculo independiente. Las 62 filas en centavos de logs/grupos.csv coinciden byte a byte con las originales.

En G5/src/mesa.js se mantiene groupMargin. Se resta una sola vez el aporte que ya no cabe y el refuerzo si supera 80 habitaciones-noche. La referencia independiente calcula con y sin grupo. A 25 alternativas diarias, 26 habitaciones aportan $1.594.800 y 27 aportan $1.219.600. El piso para 30 es $106.332,14. El límite del formulario es $10.000.000, probado un centavo debajo, igual y arriba. Se conserva el requisito de continuidad y consentimiento para mover fechas. Sin lista de cuartos no se sustituye por cero. La pestaña anterior solo ilustra ingresos. Mesa es la referencia de contribución. Durante una edición apareció texto previo en un diálogo cerrado. control.js lo limpia y la prueba exige además que la impresión quede vacía mientras se edita.

## Navegador opcional en otra copia
Con Chromium en /usr/bin/chromium, Playwright y PyMuPDF locales, ejecutar python3 -B final.py y python3 -B comercial.py solo en copia descartable con carpeta capturas vacía. Regeneran PNG y PDF. Comparar contenido, no bytes del PDF. Chromium 156 sin conexión cargó el HTML completo mediante set_content. Se probaron 390×844, 768×1024, 1024×768 y 1440×1000. Se midió ancho del documento y se registraron errores y solicitudes, sin desbordes globales ni tráfico observado. Se comprobaron interacción, navegación, edición pendiente, informe, memoria, texto y contenido extraído de impresos E1, Mixta, E2 y E3. E1 y Mixta retiran temporalmente una fecha en la página de prueba. Se restaura antes de seguir. No se alteran los datos distribuidos. Ver logs/web.txt y comercial.txt. No hubo iPad físico ni Safari. La sonda adicional abrir.py contra file:// fue bloqueada por política del navegador antes de ejecutar la página. Ver logs/apertura.txt. La apertura desde Archivos de iPad puede limitar JavaScript. Usar Guia.png y capturas para lectura sin PDF.

Pendiente de auditoría independiente de ambas copias. Las hipótesis comerciales y el control local de confianza no equivalen a disponibilidad real ni a permisos de producción.
