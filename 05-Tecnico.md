# Xenia Executive · Línea B · 2F | DATOS SIMULADOS

## Alcance y procedencia

Carpeta aislada Xenia2F. Solo archivos estáticos de executive-2e de marcesvetliza-ui/maran-pms, revisión 6c3c0b7886376657770acb95ef22e9ecf5f3cd15 leída sin cambiar de rama. base.sha256 enumera los siete archivos de referencia intactos, excluidos del paquete como carpeta. No es necesario conseguirlos para usar el HTML. La copia de trabajo conserva los datos sintéticos en src/datos.json, SHA256 9a63635ba6ad697158106bb9d8f1fad440dca62f893728765242a10a47ff2ab9, semilla 66027. Las entradas ya están valoradas. No se importó un motor del PMS ni se simularon decisiones sobre sus servicios.

HTML autónomo sin dependencias de ejecución, sin almacenamiento persistente y con conexiones inhibidas por política de contenido. Extraer o descargar y abrir con JavaScript habilitado. En iOS una vista previa o el navegador integrado del chat puede mostrar solo un documento estático. Alternativas portátiles en 03-Guia.pdf y 04-Direccion.pdf. Importes en ARS, IVA y descuentos incluidos antes de comisiones. Alojamiento comprometido, sin extras ni inferencias de facturación, cobro o márgenes.

## Inventario de implementación

- src/app.js, style.css, explain.js y bridge.js adaptan navegación, ventas, evolución, señales y atribución. src/icons.json y LICENCIA-lucide.txt conservan los recursos integrados.
- direccion.js arma Hoy, con una prioridad por causa, máximo tres. Puntos de partida ilustrativos 20 por baja ocupación, 60 por pickup, 62 por bajas, 70 por precios incompletos. Suma 22 si el pickup deja hasta tres libres, hasta 12 por importe diario registrado y hasta 10 por proximidad. Es un orden de revisión sujeto a cobertura. El resto está en Señales. La comparación usa días efectivos y las mismas estadías. Ventanas del día posterior al corte hasta +400 inclusive a las 06:00 de Argentina. 36 cortes entre 25/11 y 31/12/26, hueco 18/12. Agrupación mensual desplegable en períodos largos.
- motor.js y sim.js implementan cálculo directo e inverso, edición, escenarios por corte y período en memoria, restricciones y curva con tabla de puntos representativos. dos.css adapta la presentación. Calcular aplica la edición. Cambiar de vista antes descarta el borrador. Volver recupera el origen. Restablecer limpia la alternativa. La referencia de Hoy es siempre el presupuesto inicial.
- extras.js incorpora grupos, hasta tres alternativas, sensibilidad, temporada artificial por anticipo, decisión y revisión si hay otro corte, informe y texto manual. No se envía nada. Comparar → Cargar ejemplos reemplaza las alternativas actuales tras confirmación. Para ensayar 290 a $112.000, duplicar antes de cargar los tres modelos. La segunda temporada se construye aparte con inventario de 60–64, ocupación dependiente de fecha y anticipación, sin equivalencia por eventos móviles. No completa su 09/02/26 ni su corte del 18/12/25. Revisión de decisiones por siguiente foto disponible, sin inferencia causal.
- 04-Simulador.xlsx es un subconjunto mensual, con entradas en celeste y metas fijas. No verifica cupo por día, continuidad, todas las incompatibilidades de edición ni elasticidad. El PDF de dirección reproduce un ejemplo con las tres alternativas precargadas. Impresión de otros rangos sujeta a impresora y longitud.

## Identidad y calidad

Los 16.323 registros de versiones originales enlazan por unidad y vigencia. En la muestra hay una prestación por reserva. journal usa movimiento compatible único con reserva, fecha de operación y transición, o la pareja explícita de salida y entrada por cambio de fecha. No elige el primer evento para resolver ambigüedades. El diario original no permite descubrir acciones no registradas ni demostrar la secuencia intradiaria completa.

La variante enriquecida se mantiene separada. Cada movimiento presenta identidad, día efectivo, orden, efectos por unidad estable, revisión anterior y posterior. Se ordena por día y secuencia, con comprobación de continuidad desde el corte inicial al final. Reintentos idénticos se colapsan. Una colisión o enlace dudoso impide acreditar el cierre. Se supone que el emisor aporta identificadores fiables y revisiones completas. Si faltan movimientos no observables entre dos fotos iguales, solo una garantía externa de integridad permitiría descartarlos. No se resuelven fusiones ni divisiones reales.

bridge compara aportes registrados dentro del período y verifica importes y noches por separado. Variación sin explicación = total menos comercial menos información. Se señalan también líneas pendientes y magnitud absoluta, aunque se compensen. Los errores de estructura no son necesariamente monetizables. Sin valoración en un extremo con ventas no hay delta monetario comparable. No se concluyen tarifas por ADR. Los 21 ejemplos de parejas directas son distintos del recorrido journal de revisiones de R. En R ambas órdenes dan $30.000 comercial, $20.000 información, $0 pendiente y 0 noches.

En febrero 89 altas y seis bajas de una noche aportan $9.665.500 y −$717.000. Cambio de fecha +$20.500, tarifa +$8.000, traslado $0. Total +$8.977.000 y +83 noches. Al cierre, 1.848 físicas − 75 bloqueadas = 1.773 vendibles = 1.208 firmes + 85 provisionales + 28 pendientes + 452 libres. Confirmed es firme, tentative provisional y reserved pendiente. Los 1.092 valores conocidos incluyen siete cortesías y tres descuentos completos. $115.263.000 conocidos + $12.272.000 de 112 estimadas. Cobertura valorada 1.204/1.208 y conocida 1.092/1.208. Cuatro faltantes.

## Cálculo y límites

Centavos enteros y porcentajes en puntos básicos. Descuentos futuros por unidad y cambios sobre el total estimado se llevan al centavo más próximo. La presentación no decide el cumplimiento. Tras ajustes, V vendibles, F firmes, R valoradas, L libres, I importe. Convertir cancela la retención provisional sin volver a consumir cupo. Liberar devuelve libres. Anular descuenta conocidas y agrega cupo solo si se autoriza reventa. Sin reventa sale también del denominador vendible. Una rebaja existente se separa de las bajas. Completar precios modifica R e I. Ocupación = F/V, ADR = I/R, RevPAR = I/V. Sin denominador se informa no aplicable. Con capacidad y cero ventas el ingreso es cero.

Para n ventas valoradas entre 0 y L, exigir F+n ≥ objetivo de ocupación × V. Mínimo adicional monetario = máximo de 0, ingreso objetivo − I y ADR objetivo × (R+n) − I, omitiendo metas inactivas. Dividir por n positivo y subir al centavo o peso. Para n=0 evaluar directamente. Se recorren todos los enteros a precio fijo. Las restricciones son lineales, de modo que el intervalo puede tener límite superior. El directo admite nuevas sin precio. La inversa supone las nuevas valoradas. Los logros parciales son condicionales.

Control manual de redondeo. Bloquear 50 deja 1.723 vendibles y 402 libres. Se necesitan 171. $32.465.000 / 171 = $189.853,801169… El piso es $189.853,81. Con 224 manda ingreso y con 225 ADR en la base. Con 300 se exigen $40.913.000. Convertir 85 por $9.116.500 mantiene 452 libres y requiere 126 nuevas a $185.305,56. Una baja de 20 por $2 M, completar cuatro por $400.000 y mejorar estimaciones 10% deja $127.162.200, 1.188 firmes y 472 libres.

Las decisiones agregadas no asignan habitaciones. Para el reparto se contrasta la base por fecha, categoría ficticia (cuarto − 101 módulo tres) e intersección de cuartos. No se certifica el reparto tras ajustes agregados. Grupos opera sobre lo observado. Grupo de ocho del 6 al 8 con 2/17/20 libres y cero cuartos comunes. El 7 al 9 admite el pedido en esta base. Desplazadas = suma diaria de demanda alternativa limitada al cupo menos la parte que sigue cabiendo. Piso de equilibrio = ingreso desplazado dividido por noches de grupo, elevado al centavo. No hay cálculo de rentabilidad ni predicción.

## Verificación reproducible en copia privada

Node 24.22.3, Python 3.12.14, Chromium local con Playwright. Los comandos siguientes reconstruyen archivos en el directorio donde se ejecutan. Usar otra copia para conservar las huellas. No hacen falta para abrir el HTML.

    python3 -IB src/armar.py
    node pruebas/logica.cjs
    python3 -IB pruebas/datos.py
    node pruebas/referencia.cjs > pruebas/contraste.json
    python3 -IB pruebas/planilla.py
    python3 -IB pruebas/completa.py
    python3 -IB pruebas/guia.py

Para la planilla se requieren xlsxwriter y openpyxl. Para navegador, Playwright y Chromium en /usr/bin/chromium. Los registros se adjuntan en pruebas. El conjunto final pasó 250 verificaciones de lógica, incluidas 180 variaciones de la inversa y 21 casos directos, pruebas de signos, centavos, fechas, cobertura, grupos, seis lecturas de texto sintéticas y enlaces de movimientos. El verificador independiente rearmó 14.400 fechas y revisó 4.042 eventos. Rechazó cinco adulteraciones en ambos soportes en memoria, importe, traslado duplicado, clasificación, evento eliminado y grupo repetido. Python contrastó 14 escenarios con Node y leyó las 154 fórmulas y sus valores precargados. No hubo recálculo en Excel o Numbers.

Chromium real sin conexión recibió el contenido completo mediante set_content. El entorno impidió abrir file:// por política. Se comprobaron navegación y ancho de página en 1440×1000, 1024×768, 768×1024 y 390×844, emulando tacto en las tres últimas. No se detectaron solicitudes de página ni excepciones. No se verificó hardware iPad, Safari, lectores de pantalla, navegación del historial nativo ni cada combinación. La prueba de 400 fechas identificó 393 comunes y ausencia de comparación global. Se verificaron los retornos internos, las ventanas rápidas, cortes manuales, botones, edición y reinicio. Las capturas completas de ventanas modales pueden ubicarse al final de la página por la posición de desplazamiento. Usar las capturas de elementos y la guía. La revisión de mensajes sintéticos no constituye seis recorridos históricos reales.

Incidencias conservadas. Primer conteo 238/239 por incluir marzo en el corte de prueba de salida de febrero. Se corrigió la selección de la prueba. El arnés ampliado duplicó un nombre de formato, corregido antes de ejecutar los 250. La primera comparación independiente de planilla falló por un factor diez en la conversión de puntos básicos de su verificador. Se corrigió y se repitió antes de generar el libro. En 768 el selector automático encontró el botón de reinicio oculto. Se usó el acceso visible de Período en las cuatro resoluciones. El navegador requirió un perfil temporal privado y carga sin URL. No se simuló un pase de file://.

Nada se publicó ni se integró. No se tocó el PMS. Sin acceso real, sin medición de rendimiento, sin recuperación productiva. Piloto bloqueado. El margen sigue siendo p95 inferior a 5% de degradación por operación. 2D.4 inconcluso para 66 y sin ensayo para 150 y 300. Aceptación del propietario pendiente.
