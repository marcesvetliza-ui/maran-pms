# A2.1 · Dictamen de integridad histórica
**DATOS SIMULADOS.** Resultado favorable para el contrato local acotado. El ensayo no acredita fuentes operativas, permisos entre servidores, continuidad de producción ni rendimiento.

## Evidencia antes y después
La referencia está en referencia/Executive_2G3_A2.zip. El ensayo nuevo antes.py reproduce los defectos sobre la copia previa. Ver logs/antes.txt, logs/a21.txt y logs/optimizado.txt.

|Caso|A2 original|A2.1|
|---|---|---|
|R/U1, 1 de febrero, Q1 y Q4, dos líneas|La función photo genera 2 noches y 20.000.000 de centavos. No se atribuye ese resultado al lector restaurado ni a datos del hotel.|journal rechaza el vínculo contradictorio antes de construir la foto. Una U2 legítima sí suma la segunda noche.|
|Fallo de escritura en 30.json|27, 28 y 29 visibles, se pudo leer 28. Al repetir quedaron siete archivos.|Nada se activa. Reader informa restauración incompleta o sigue leyendo el conjunto anterior.|
|31.json previo incompatible|Se escribieron 27 a 30 junto al archivo conflictivo.|El archivo heredado fuera del directorio de generación no se importa. Si la colisión está en la generación reservada, se rechaza sin mezclar archivos.|
|Dos cambios inseparables|No había declaración externa de completitud.|La ausencia terminal de U2 se detecta en recepción y recuperación aun actualizando la huella de eventos.|
|Lote posterior sin X|Mismos cortes con y sin X.|Aunque las fotos coincidan se rechaza quitar hechos previamente publicados.|
|Reglas fijas del ejemplo|El recuperador comprobaba fechas e importes concretos con assert.|El lector verifica estructura, serie, eventos y valores explícitamente. Costa, con 8 habitaciones, calendario de enero, archivo lunes.json e importe de 12.345 centavos, también se recuperó.|

## Identidad y tiempo

historia.py es el lector. ejemplo.py fija los datos del ensayo y pruebas.py contiene expectativas independientes. El ámbito agrupa cliente, hotel, instalación de origen, conjunto y época. La referencia de negocio es reserva, unidad y fecha local de prestación dentro del ámbito. Una misma unidad puede tener distintas noches. La clave de la línea fuente se vincula uno a uno y permanece estable. El cuarto y la categoría asignada pueden cambiar. Se guardan condiciones iniciales y vigentes, metadatos de regla, versión, origen del importe, calidad y moneda. En esta versión se exige una nueva transición explícita para cambios de identidad. División, fusión y reasociación implícita se rechazan. No se deducen linajes.

Cada efecto tiene id, revisión consecutiva, valor anterior y posterior. Un lote agrupa efectos simultáneos con el mismo par de instantes. La declaración esperados vincula lote, identidad de servicio e id de efecto. El generador la arma con la serie completa antes de permutar, perder o repetir entregas. No es una fuente certificada. Si el productor borra el último cambio antes de declarar el conjunto y no hay evidencia anterior, el lector no puede descubrirlo. Se exige la declaración y una huella de índice de confianza externa. Reintento idéntico se ignora. Un conflicto, ruptura de cadena o referencia cruzada bloquea el conjunto.

Se ordena por efecto y revisión. Se exige que cada antes coincida también en la revisión visible al instante de conocimiento. Las observaciones empiezan en D+1 y terminan en D+400. El bloqueo se aplica desde el inicio hasta el fin exclusivo. Dos bloqueos sobre Q2 descuentan una unidad y figuran juntos en conflictos. Denominador físico 66 y vendible 65. Las tarifas desconocidas se excluyen del numerador y de las valoradas. Sin ninguna valorada con firmes, el importe es nulo. Un cambio solo de procedencia se rechaza si no concilia, aun con iguales importes y huellas de archivo recalculadas.

## Qué sabía Dirección

- El 28/12/2026 a las 06:00:02 ART, $100.000 estimados de plan. Corrección efectiva el 27 a las 11, conocida el 28 a las 11. Revisión del mismo instante al 31, $120.000 de contrato. La diferencia es información, sin una noche adicional.
- El 29 queda una constancia de falta, con observada nula. Si desaparece ese archivo se rechaza el paquete. El hueco original queda preservado. No se permite guardar una decisión sobre ese hueco.
- Faro incorpora y cancela X el 28 entre cortes. Al retirar ambos movimientos en otra historia experimental, las cuatro fotografías siguen iguales. El cambio de cuarto, la suba y la reversión de tarifa posteriores se conservan como eventos.
- Una decisión guarda generación, nombre y huella de revisión. El registro auxiliar se exportó y volvió a abrir en otra instancia de Reader. El acceso exigió otra autorización, siguió apuntando a $100.000 y rechazó sustituir el identificador de generación. La autoridad y su archivo de decisiones son simulados y se consideran de confianza. No hay sincronización de revocaciones entre procesos independientes.

## Publicación local y fallos

1. Validar índice por huella externa, archivos declarados y ámbito. Conciliar cada foto contra el diario, incluida la desagregación. Las expectativas originales de 1.600 días se contrastan aparte. La capacidad física es constante en cada paquete de prueba.
2. Serializar escritores con flock por hotel en Linux. Conservar solo avances de serie dentro de la continuidad y sin recortar hechos ni modificar cortes existentes. El reintento del mismo contenido vuelve sin duplicar.
3. Escribir bajo directorio temporal del destino, vaciar archivos con fsync, volver a verificar el conjunto y moverlo al directorio identificado por su huella. Una generación preparada no implica activación.
4. Sustituir un solo archivo activa mediante os.replace dentro del mismo sistema de archivos. Reader resuelve una sola vez la generación de cada consulta. Un lector iniciado antes del cambio conserva su versión. Se ejecutaron una carrera de lectores coordinada, dos escritores del mismo lote y fallos antes de activar, al sustituir el puntero y después. Si se interrumpe después, la versión nueva ya está activa y es reconocida al repetir. Sur continúa independiente.

La garantía cubre visibilidad lógica por esta interfaz local, con archivos inmutables y escritores cooperantes. No se impide explorar físicamente el directorio. No se simuló corte eléctrico, destrucción de procesos, corrupción del disco ni durabilidad de directorios. No hay firma remota, recuperación de permisos reales, borrado de generaciones, transacción PostgreSQL o rendimiento verificado. Un fallo antes de activar puede dejar una generación preparada sin publicar. No se selecciona por antigüedad del archivo.

**Siguiente hipótesis, sin ejecutar.** Conservar decisiones tras reinicio abrupto del lector y pérdida de una copia del índice, exigiendo denegación ante cualquier versión no autenticada y cero mezclas entre dos generaciones. Detener ante una sola decisión que cambie de revisión. Requiere autorización específica.
