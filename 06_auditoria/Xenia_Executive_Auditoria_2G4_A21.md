# Xenia Executive | Auditoría independiente de 2G.4 y A2.1

**24 de diciembre de 2026 · Informe privado para Dirección · Datos sintéticos en ARS**

## A. Decisión ejecutiva

| Frente | Dictamen | Motivo |
|---|---|---|
| 2G.4, negociación de grupos | **2. Aceptar con observaciones no bloqueantes** | Los máximos, el rechazo, el piso y los centavos se reproducen. Los mensajes ante evidencia incompleta y la explicación de restricciones necesitan ajustes. La aceptación cubre únicamente la demostración y su inventario sintético completo. |
| A2.1, historia y recuperación | **3. Devolver para correcciones puntuales** | Resolvió los dos fallos de A2 en las pruebas propuestas. Otros datos admitidos por el propio lector pueden hacer desaparecer una venta, duplicar un corte o permitir un retroceso tras perder la referencia activa. |

**Decisión empresarial.** En el ejercicio del 13 al 15 de julio, con 25 ventas alternativas diarias posibles, negociaría 10 habitaciones por noche si el cliente admite ese cupo. El aporte supera en $854.000 al pedido de 30. Si se esperan 30 ventas alternativas por día, negociaría cinco. Con ese nivel de demanda y un mínimo de 27, rechazaría o renegociaría. Estas conclusiones dependen de que la tarifa, los costos y la demanda supuestos sean válidos.

**Prioridad.** Corregir y volver a auditar el lector histórico en laboratorio. Mantener la demo económica disponible para evaluar escenarios. No autorizar integración, captura real ni piloto.

## B. Evidencia y reproducibilidad

- [Entrega auditada](https://github.com/marcesvetliza-ui/maran-pms/tree/3b04363d9b4022477796e1ebba769c2e087ce70a) · 3b04363d9b4022477796e1ebba769c2e087ce70a.
- [Referencia anterior](https://github.com/marcesvetliza-ui/maran-pms/tree/868212e0fa7334f8f0308ef9348c739f9ce8b7a2) · 868212e0fa7334f8f0308ef9348c739f9ce8b7a2.
- Usé los SHA fijos. Concatené las tres partes en orden 00, 01 y 02. El ZIP original de 16.110.504 bytes superó la comprobación de archivo y coincide con la huella solicitada. No utilicé el ZIP automático de GitHub.
- Los 81 archivos incluyen el manifiesto. Las 80 entradas pasaron. Comparé el manifiesto con la raíz del commit y cotejé por separado 18 archivos clave de esa raíz con la extracción, entre ellos los motores, pruebas, documentos y CSV. No hice un nuevo inventario de todo Git.
- El ZIP anterior incluido coincide con la huella histórica. Sus 70 entradas coinciden con el manifiesto obtenido del commit anterior. Ejecuté antes.py sobre esa copia y su salida coincidió con logs/antes.txt.
- Inspeccioné repetir.sh y las dependencias locales. Ejecuté el script en copia descartable con Node 24.24.0 y Python 3.12.16. Finalizó correctamente. El HTML reconstruido coincidió byte a byte con el original. Las salidas de grupos y de historia coinciden con sus respectivos registros. La ejecución normal y con optimización de Python produjo la misma salida, también en los ensayos históricos propios.

| Objeto | SHA-256 comprobado |
|---|---|
| ZIP original 2G.4 y A2.1 | 735755bda19e9806edeb684f98e31feb636984ed2c13a787be39bebebc0b6a79 |
| SHA256SUMS | ca7b41604b8a3e3720e6b24df23d29b074359844e44dcb330941d2d32bc8b942 |
| Xenia_Executive_2G_4.html | be44b5d88cf7fed8ee56674f05f28b2332eeeeb518f16e0f3588dc07133fbb86 |
| G4/src/mesa.js | 08d30ab5d8d2463c4fec40034f297d7dd92bf78b1041655c28f6026df642a680 |
| A21/historia.py | 9f8ac576011f5e09c42b343f81e4e5b53f79392f2333cc0fd12d8de506b801bb |
| logs/grupos.csv | 9b02a79bab4d5287bbad01f85c2228df652bc36c33c0f602687417a5c8ed984b |
| ZIP anterior | c891fed7df7ab71bdf6dc36e42967adc8f627d5dfd224ee70cc2c9a75e5d3c21 |

### Reproducción de controles existentes

| Control | Resultado observado |
|---|---|
| Lógica heredada | 250 aprobadas, 0 fallidas |
| Escenarios y atribución | 500 escenarios, 80 órdenes de procesamiento |
| Datos | 14.400 fechas, 4.042 movimientos y 5 alteraciones rechazadas |
| Consulta | 14 escenarios y 6 alteraciones detectadas. Sin recálculo dentro de Excel |
| Presupuestos | 200 casos |
| Equilibrio | 540 configuraciones y 241.515 cantidades enumeradas |
| Grupos | 6.758 contrastes reproducidos y contrastados por otro método |
| Historia | 32 permutaciones, 1.600 filas de referencia, validaciones de restauración y lectura en ambos modos |

Las poblaciones se superponen. Las cifras de la tabla no se suman. La coincidencia de huellas prueba correspondencia con la referencia utilizada. No acredita por sí sola la autenticidad del productor ni la integridad económica de lo que declaró.

## C. Auditoría económica y funcional

### Comprobación independiente

Usé un segundo cálculo en Python con Decimal. Cada día sin grupo aporta el menor entre demanda y cupo multiplicado por la contribución alternativa. Con grupo se repite el cálculo sobre la capacidad remanente. Sumé el precio bruto del grupo, resté su comisión redondeada al centavo sobre el total, el costo variable y un único refuerzo cuando corresponde. Finalmente resté el aporte sin grupo. Así no se utiliza la función de desplazamiento del motor para construir el valor esperado.

El desayuno se presume incluido una vez en los $30.000 de costo agregado. No hay un segundo descuento por desayuno ni una segunda deducción de desplazamiento. La contribución alternativa ya está expresada como aporte. El precio del grupo se conserva para todos los tamaños. No se probaron costos reales, devengamiento, impuestos, cobros ni beneficio neto.

| Demanda | Habitaciones por noche | Sin grupo | Grupo tras comisión y variable | Alternativa remanente | Refuerzo | Aporte incremental |
|---:|---:|---:|---:|---:|---:|---:|
| 25 | 0 | $6.750.000 | $0 | $6.750.000 | $0 | $0 |
| 25 | 10 | $6.750.000 | $2.448.000 | $6.300.000 | $0 | **$1.998.000** |
| 25 | 26 | $6.750.000 | $6.364.800 | $1.980.000 | $0 | $1.594.800 |
| 25 | 27 | $6.750.000 | $6.609.600 | $1.710.000 | $350.000 | $1.219.600 |
| 25 | 29 | $6.750.000 | $7.099.200 | $1.170.000 | $350.000 | $1.169.200 |
| 25 | 30 | $6.750.000 | $7.344.000 | $900.000 | $350.000 | $1.144.000 |
| 30 | 5 | $8.100.000 | $1.224.000 | $7.650.000 | $0 | **$774.000** |
| 30 | 29 | $8.100.000 | $7.099.200 | $1.170.000 | $350.000 | −$180.800 |
| 30 | 30 | $8.100.000 | $7.344.000 | $900.000 | $350.000 | −$206.000 |

La planilla CSV adjunta detalla las 62 filas. En los dos máximos se desplazan cinco noches. Pasar de 10 a 11 con demanda 25 reduce el aporte en $25.200. De 26 a 27 se pierden $375.200 al activarse el refuerzo. Para demanda 30 y mínimo 27, el mejor cupo entre 27 y 30 es 27, pero pierde $130.400 frente a rechazar.

**Sensibilidad.** Recalculé por separado las 62 filas y el producto de seis precios, tres importes de refuerzo, tres comisiones, cuatro demandas y 31 opciones. Hubo cero diferencias en aporte y desplazamiento. También confirmé los ganadores de la grilla y comprobé 6.480 pisos de cantidades positivas con el centavo anterior cuando correspondía.

| Tarifa del grupo completo, demanda 25 | Resultado total |
|---:|---:|
| $106.332,13 | −$0,72 |
| $106.332,14 | +$0,12 |
| $106.332,15 | +$0,95 |

**El cambio del verificador está justificado.** En G4/grupos.cjs, líneas 7–16 y 44–46, separar cociente y resto conserva la comisión redondeada y evita un producto intermedio inexacto. El motor usa BigInt en G4/src/mesa.js, líneas 13–17. Con 21 noches, 99,99% y costo de 252.000.000 centavos, los precios de 119.999.999.761, 119.999.999.762 y 119.999.999.763 centavos devuelven −1, 0 y 0 centavos por Decimal. El registro del fallo anterior indicaba −1 en el medio. El piso es correcto. No vi relajación de la condición en el código entregado. El registro solo no permite certificar toda la evolución del verificador.

### Casos adicionales

- Demanda cero, superior al cupo, aporte alternativo cero, comisión cero o extrema, oferta cero, costo mayor al precio y todos los pedidos negativos. El rechazo conserva valor cero. Cuando todos empatan a cero, propone renegociar.
- Con un único tamaño permitido de 13, el aporte es $1.922.400. Con pedido indivisible de 30 y demanda 30 se rechaza. Los rangos sin múltiplos y mínimos inválidos se rechazan. Con umbral de 78 noches, 26 no activa el refuerzo y 27 sí.
- El 6–8 de febrero hay 2/17/20 libres y cero cuartos comunes. Incluso ingresando 160 días de flexibilidad sin activar el consentimiento se estudia solo la ventana original. El botón de julio reemplaza explícitamente el ejemplo. El escenario de noches sin una habitación común se rechaza si se exige continuidad. La categoría insuficiente no compite.
- Con un inventario de ensayo de seis fechas, la alternativa cercana comenzó el 14 y la de mayor aporte el 16. En empate positivo se priorizó la cercana. Con dos excepciones de demanda y contribución por fecha se obtuvo un máximo de 26 y $1.804.799,74. La grilla de 6.758 no equivale a agotar todas las posibles series diarias.
- En el comparador de febrero, A aporta $23.680.800 y B $23.780.000. Solo A pasa con ADR obligatorio. Con ADR preferido ambas pasan y B sacrifica $4.894,91 por noche valorada. En ambos casos falta acreditar cupo diario. Las noches nuevas sin precio invalidan la comparación de aporte. El optimizador de grupos usa una tarifa única explícita y no admite tarifas ausentes por día como modelo.
- Copiar cero noches sobre diez salidas activas mantuvo el cálculo anterior en la prueba de lógica. Seleccionar el 6 de febrero desactivó la política mensual y separó la sesión. P1 usa 1.761 vendibles y M1 1.773. El ejercicio de equilibrio mantiene ganancias de 1.342 a 1.400, pérdidas de 1.401 a 1.414 y ganancias desde 1.415. No debe interpretarse P1 como conciliación del mes observado.

### Experiencia del propietario

El titular de Mesa de decisión permite identificar la cantidad y el aporte, seguido por el pedido y el costo de otra habitación. En el ejemplo de julio se entiende la conclusión en una primera lectura. En móvil el detalle exige desplazarse. Las excepciones y la diferencia frente al pedido original se mezclan en un bloque denso. Pondría en la primera pantalla cantidad, fecha, diferencia frente al pedido y condición de aceptación. No cronometré a un usuario.

Inspeccioné las capturas del óptimo en los cuatro anchos y el texto de los ocho PDF de grupo y A/B. Cada uno tiene una página y contiene las cifras centrales esperadas. En la simulación de funciones de JavaScript, el resumen de pantalla incluyó las líneas del texto exportado de julio. G4/src/mesa.js, líneas 123–136 y 203–230, y extras.js, líneas 73–86, comparten cálculos de informe y memoria. La memoria es de sesión. Los controles de borrador se encuentran en control.js, líneas 51–76. 

**Límite visual.** El lanzador de Chromium local apuntaba a un ejecutable ausente. WebKit tampoco pudo abrir una pantalla local. No se instaló software. No repetí los clics, toques, navegación, cambios pendientes, impresión ni medición de red. Los recorridos a 390×844, 768×1024, 1024×768 y 1440×1000 sin desbordes ni solicitudes son evidencia del autor. El HTML restringe conexiones externas. No se acreditó Safari, iPad físico o impresora real.

## D. Historia y recuperación

**Correcciones heredadas confirmadas.** La referencia A2 reprodujo dos firmes por $200.000 al duplicar R/U1 y permitió leer el 28 con el lote incompleto. En A2.1, cambiar el identificador y la habitación de esa misma prestación produjo «identidad contradictoria». Una U2 verdadera sí añadió la segunda noche. Otra fecha de U1 fue válida. El traslado de Q1 a Q3 mantiene identidad. La división y fusión no admitidas se rechazan. Se controlan reintentos idénticos, contradicciones, secuencia de revisión y estado anterior. Los movimientos fuera de orden se ordenan por tiempo efectivo, revisión e identificador.

**Dos relojes.** El 28 de diciembre a las 06:00:02 se conservó una firme estimada de $100.000. La regularización efectiva el 27 se conoció el 28 a las 11. La revisión con conocimiento al 31 mantuvo una firme y elevó el importe a $120.000. Los $20.000 corresponden a información y no a una venta. Una decisión guardada siguió apuntando a la revisión original al avanzar la generación y al reabrir el registro con autorización. El 29 siguió faltante. Se rechazó guardar una decisión sobre ese hueco.

**Inventario y diario.** Dos bloqueos de Q2 reducen una unidad y registran ambos motivos de conflicto. El fin exclusivo funciona en fechas canónicas. Los totales distinguen conocidas, estimadas y faltantes, incluido importe nulo sin cobertura. Moneda superior incompatible, origen alterado sin conciliación y precio numérico declarado desconocido se rechazaron. Las excepciones encontradas se detallan abajo.

**Completitud.** La declaración externa de efectos permite rechazar la falta terminal de U2 en un lote de dos, incluso con el archivo de eventos vuelto a sellar. Una declaración ausente o incongruente se rechaza. Si se quita U2 antes de producir la declaración y esta solo anuncia U1, el lector acepta una operación de una unidad. No tiene otra fuente para conocer la segunda. La misma limitación vale para una venta y cancelación omitidas entre dos cortes cuando nunca se informó ninguna. Si hubo un diario anterior, la comparación de identificadores y contenidos sí detecta su recorte con el puntero intacto.

**Fallos de recuperación.** Inyecté interrupciones antes de cada una de las siete escrituras de archivos de datos y la del índice, después de preparar, antes de activar y después de activar. Repetí con destino vacío y con generación anterior. Antes del cambio el lector recibe «restauración incompleta» o la generación íntegra anterior. Al fallar después del cambio se observa el conjunto nuevo. Los reintentos terminaron correctamente. Se corroboró el fallo simulado de os.replace de la suite. No se simuló una escritura físicamente desgarrada.

- Un lector que empezó antes del reemplazo terminó con su generación fijada. Dos escritores del mismo lote y una prueba adicional de dos series distintas convergieron a la versión esperada. Esta última tuvo una intercalación observada, no una demostración exhaustiva de concurrencia.
- Un archivo extraño fuera de la generación no se incorpora. Un directorio de generación reservado pero incompatible se rechaza. Cambiar una foto tras publicar o corromper el índice impidió la lectura. Eliminar el índice también la impidió. Repetir la restauración normal con una fuente sana no reparó esa generación porque primero se valida la dañada.
- Faro y Sur conservaron ámbitos separados. Un error en una fuente no destruyó las versiones activas. El lector exige concesión, revisa de nuevo el permiso tras validar y requiere reautorización después de cargar decisiones. La revocación archivada se conserva cuando se carga ese registro. Otro lector ya autorizado no recibe la baja automáticamente. Es una limitación declarada.
- El recuperador administrativo dispone de acceso local a los archivos. La separación de Reader es lógica y supone que quien concede permisos y quien proporciona la huella son de confianza. Las huellas por sí solas no identifican al emisor.

## E. Hallazgos reproducibles

Las líneas corresponden al commit fijo. En los ensayos de entrada usé el generador sintético con sus propias huellas válidas, en directorios temporales. Los estados observados no son incidentes de Maran.

### H1 · Alta · Se pierden prestaciones o bloqueos con fechas compactas

**Archivo.** A21/historia.py, key 17–20, journal 43–48, photo 62–71.

**Caso y resultado.** En el primer alta de Faro cambiar solo la fecha de servicio a 20270201. Emitir el lote con ese único evento y recuperar. La identidad se normaliza, pero la comparación diaria usa el texto original. El 1 de febrero aparece con cero firmes y $0 en lugar de una firme y $100.000. En otro ensayo, un bloqueo con inicio 20270201 y fin 20270204 dejó 66 vendibles en vez de 65.

**Riesgo y corrección.** Subestimar ingresos o vender una habitación bloqueada. Normalizar antes de agrupar y comparar, o rechazar formatos no canónicos antes de publicar. **Regresión:** repetir ambas formas para venta y bloqueo, con y sin mezcla entre revisiones. Exigir igualdad económica o rechazo explícito en Python normal y optimizado.

### H2 · Alta · Perder la referencia activa elimina la protección contra retroceso y recorte

**Archivo.** A21/historia.py, pointer 103–106, recover 107–136 y Reader.read 151–161.

**Caso y resultado.** Activar series 1 y 2. Intentar serie 3 sin el alta y baja intradía de X. Se rechaza por historia recortada. Simular pérdida de activa en la copia y repetir. La serie 3 pasa, sin X. En otra prueba también se pudo reactivar la 1. La lectura inmediata sin puntero sí se bloquea. Las carpetas anteriores siguen físicamente presentes.

**Riesgo y corrección.** La recuperación puede presentar como vigente una historia reducida sin que cambien los cierres. Distinguir instalación vacía de continuidad desconocida. Exigir una referencia de última activación independiente y confiable o detenerse para recuperación administrativa. No seleccionar por fecha ni por mayor serie, ya que puede haber generaciones preparadas sin activar. **Regresión:** puntero perdido, viejo, corrupto y válido, con versiones preparadas y activadas, serie inferior y superior recortada. Solo aceptar continuidad acreditada.

### H3 · Alta · Dos originales para el mismo instante programado

**Archivo.** A21/historia.py, ts 15–16 y check 86–98.

**Caso y resultado.** Al calendario normal agregar otra revisión 1 programada 2026-12-28T09:00:00+00:00, equivalente a las 06:00 ART, con observación y conocimiento a las 13:00 ART. El lote aceptó simultáneamente una original con una firme y $100.000 y otra con dos firmes y $220.000. La clave de unicidad conserva la cadena de texto.

**Riesgo y corrección.** Dos informes podrían atribuir resultados incompatibles al mismo corte original. Usar el instante normalizado con ámbito y revisión. Conservar el texto local como evidencia. **Regresión:** distintos desplazamientos horarios del mismo instante deben colisionar. Dos instantes realmente distintos deben coexistir.

### H4 · Alta · El contrato admite datos contradictorios

**Archivo.** A21/historia.py, journal 24–50, photo 67–71 y check 87–95.

**Casos y resultados.** Un primer evento rotulado anular con estado posterior confirmado crea una firme. Un origen formado solo por un espacio pasa como procedencia. Una fila con moneda interna USD dentro del paquete ARS se totaliza en ARS, sin conversión. Un corte con estado faltante y observación presente pasa con sus días calculados. La moneda superior del evento sí se verifica. La moneda dentro de la prestación es un campo adicional ambiguo que el formato no debería aceptar silenciosamente.

**Riesgo y corrección.** La lectura podría atribuir una operación incorrecta, mezclar bases o confiar en datos sin fuente. Definir campos admisibles, valores no vacíos y transiciones por operación. Exigir exclusión entre foto observada y faltante. **Regresión:** probar por separado los cuatro casos, además de una anulación válida, un hueco válido y un importe desconocido documentado.

### H5 · Media · El conocimiento puede retroceder al subir de revisión

**Archivo.** A21/historia.py, photo 53–59 y check 96–97.

**Caso y resultado.** Tras la revisión 2 del día 28 conocida al 31, agregar revisión 3 con conocimiento al 28 a las 07:00. Se acepta y el importe pasa de $120.000 conocidos a $100.000 estimados. No sobrescribe la decisión antigua, pero la revisión con mayor número puede representar conocimiento anterior.

**Corrección y regresión.** Si las revisiones representan sucesivos avances, exigir tiempo de conocimiento no decreciente. Si se admiten reconstrucciones retrospectivas, distinguirlas de la vigente. Probar consultas por instante y por revisión conservando los vínculos de decisiones.

### H6 · Media · La autorización de lectura no comprueba por sí sola la instalación de origen

**Archivo.** A21/historia.py, check 74–79, recover 113–116 y Reader 138–165.

**Caso y resultado.** Un cambio de instalación choca con los metadatos previos de un destino ocupado. En otro destino vacío se admite el mismo nombre de hotel con instalación de origen distinta. El mismo lector autorizado para Faro, S2, directorF lee el segundo conjunto. Reader usa el primer elemento del permiso para elegir el hotel y no comprueba una correspondencia entre instalación lectora y origen.

**Riesgo y corrección.** Una restauración mal encaminada puede asociar la historia equivocada a un permiso válido. No demuestra acceso cruzado entre Faro y Sur. Definir un mapa confiable de destinos y orígenes compatibles por cliente, hotel, instalación, conjunto y época. S2 puede ser destino legítimo de otro origen, por lo que no basta exigir cadenas iguales. **Regresión:** origen permitido, origen distinto con igual hotel, destino nuevo y migración expresamente vinculada.

### E1 · Media · Falta de evidencia presentada como falta de cupo

**Archivo.** G4/src/motor.js, capacityCheck 70–77. G4/src/mesa.js, ofertas 81–115 y deskGroup 143–155.

**Caso y resultado.** En una ventana de tres fechas reemplazar la lista de habitaciones de una sola noche por null. La función reconoce la falta de evidencia, pero el titular dice «Rechazar o pedir otras condiciones» y el resumen «Sin cupo compatible». No propone una venta imposible. Tampoco diferencia en el titular un dato faltante de una negativa comprobada.

**Riesgo y corrección.** Se podría perder una propuesta comercial. Usar «Verificar disponibilidad» y distinguir ventanas desconocidas de inviables. **Regresión:** inventario completo, cero plazas, fecha sin evidencia y combinación de fechas conocidas y desconocidas. Es una observación no bloqueante en la demo de inventario completo. Debe resolverse antes de usar datos parciales reales.

### E2 · Baja · El cambio marginal puede quedar fuera de las condiciones del cliente

**Archivo.** G4/src/mesa.js, ofertas 101–108.

**Caso y resultado.** Con múltiplos de cinco y demanda 25, recomienda 10. Explica correctamente que 11 está fuera de condiciones y perdería $25.200. No calcula en ese mensaje el siguiente tamaño admisible, 15, que aporta $1.872.000 y reduce el resultado en $126.000. El salto del refuerzo tampoco se destaca cuando ningún par admisible es consecutivo.

**Corrección y regresión.** Conservar el marginal de una habitación y agregar el siguiente cupo negociable y su salto de costos. Probar 10→15 y 25→30, mínimo igual al máximo y límite de capacidad. El óptimo hallado es correcto.

### E3 · Baja · Hay pisos matemáticos que el formulario no permite negociar

**Archivo.** G4/src/mesa.js, groupMargin 13–18, presentación 100 y validación 184–197.

**Caso y resultado.** Con comisión de 99,99% y demanda 25, el piso de 30 es $988.888.888,34 por noche y el control admite hasta $10.000.000. El valor es matemáticamente consistente, pero no realizable con ese control.

**Corrección y regresión.** Mostrar «sin solución dentro del rango de la demo» si el piso supera el límite. Probar justo por debajo, en el máximo y por encima. No modificar el cálculo de centavos.

## F. Límites, hipótesis y aspectos no acreditados

- **Confirmado.** H1–H4 cambian la interpretación de datos aceptados o la continuidad de la generación. H5–H6 requieren una política explícita. E1–E3 afectan la comunicación o aplicabilidad de la decisión. No encontré una diferencia aritmética en la grilla económica.
- **Limitaciones conocidas.** Si el emisor nunca declara un hecho y tampoco existe evidencia anterior, no se puede recuperar por conciliación. Un calendario inicial que omite enteramente el 29 fue aceptado. Una vez publicado el hueco explícito, no puede retirarse con el puntero intacto. Hace falta un calendario esperado independiente para detectar omisiones iniciales.
- **Recuperación pendiente.** Ante índice perdido, índice alterado o archivo modificado se detectó el daño, pero no se recobró la generación por simple reintento. Haría falta un procedimiento separado de restauración desde copia válida. Las concesiones de lectura no persisten automáticamente. Otro Reader que ya tenía permiso continuó leyendo tras una baja en la primera instancia. La carga explícita del registro archivado conserva bajas y exige nuevas altas.
- **Hipótesis y riesgos futuros.** No se observó mezcla de generaciones con los escritores cooperantes probados. El reemplazo local y el bloqueo por hotel no demuestran durabilidad frente a corte eléctrico, terminación forzada del proceso, archivos distribuidos o transacciones PostgreSQL. Tampoco se acreditaron firma de origen, permisos operativos ni resistencia a modificaciones administrativas externas.
- **Alcance comercial.** Se supone demanda diaria sustituible, precio uniforme, costo unitario y un escalón. Fechas aceptadas en un rango continuo, sin fechas aisladas excluidas. No se modelan costos extra de mudanza ni cambios de precio por tamaño. La pestaña Grupos anterior compara ingresos y muestra un parcial ilustrativo sin la política de aceptación de Mesa. No usarla como recomendación de contribución. El piso es de equilibrio y no una tarifa comercial aconsejada.
- **Fuera de alcance.** Sin lecturas de instalaciones ni datos reales, publicación, correcciones o cambios de ramas. No hubo ensayos de rendimiento. Continúa pendiente acreditar degradación del p95 inferior al 5% por operación. El perfil 66 de 2D.4 sigue inconcluso y 150/300 siguen sin ensayar.

## G–H. Condiciones para reconsiderar el dictamen

Primero devolver A2.1 con los casos H1–H6. Pedir que la nueva entrega preserve los dos éxitos de A2.1 y demuestre el rechazo de pérdidas silenciosas en Python normal y optimizado. Resolver los avisos económicos antes de usar información parcial. Repetir navegación y revisión de impresos en un entorno con navegador local. No se inició ninguna etapa posterior.
