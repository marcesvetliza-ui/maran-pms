# Guías de uso del asistente y revisión de capturas

## Revisión del 23 de diciembre: candidata para el ensayo

La aceptación del 21 de diciembre comprobó respuestas reales de reserva/ingreso y folio sin repetir cobros. La interfaz de adjuntos también se aceptó por separado. La respuesta sobre una captura de Planning quedó rechazada con `usage_guidance_review`; no se publicó. El rechazo anterior no conservó la razón semántica suficiente para atribuirle retrospectivamente una causa exacta.

La inspección posterior encontró dos diferencias de contexto que esta candidata corrige: el revisor de pasos no recibía las imágenes que había visto el asistente y la selección de evidencia podía omitir las líneas citadas al tomar solamente el comienzo de los primeros rangos leídos.

- El revisor recibe exclusivamente las mismas imágenes autorizadas del caso actual, junto con la pregunta, los pasos y su evidencia textual. Una imagen no reemplaza la cita literal exigida para cada paso ni concede herramientas o permisos.
- La selección prioriza las referencias ya leídas de la respuesta y conserva los límites de tres fragmentos, cuarenta líneas por fragmento y 5000 caracteres de código/documentación. No convierte búsquedas, pruebas, backend ni líneas sin leer en evidencia de pantalla.
- Una guía procedimental con captura no puede omitir la evidencia por no haber usado herramientas. La falta de lecturas suficientes se rechaza.
- Cada revisión deja un resultado acotado con aprobación, cantidad de capturas, referencias y códigos de fallo generados por el servidor. No guarda imágenes adicionales, citas, borradores rechazados ni explicaciones privadas del proveedor en ese registro.
- `read-usage-guidance-v2` identifica el nuevo runtime. Los historiales anteriores permanecen conservados y no se reanudan silenciosamente bajo otro runtime.

Las pruebas con SDK real, PostgreSQL descartable y proveedor sintético comprobaron transporte de la imagen al revisor, preservación del mismo intento y presupuesto, idempotencia y rechazo de citas inventadas o revisiones negativas. Pasaron 41 casos. Estas pruebas no acreditan todavía la respuesta de Planning con proveedor real. La publicación y aceptación real de esta candidata se registrarán por separado; no se aumentó el límite diario de USD 0,25 ni se cambiaron el modelo o sus precios.

## Antecedente del 20 de diciembre

El 20 de diciembre, una consulta ficticia sobre reserva e ingreso leyó código y produjo una guía. El runtime rechazó esa respuesta con el control `evidence`: exigía el recorrido de diagnóstico también para una consulta de uso. El modelo terminó en 22,608 segundos; no hubo respuesta publicada. La comprobación de aceptación falló y se conserva como tal.

La consulta liquidó ocho llamadas, con consumo interno estimado de USD 0,216375 sobre el límite diario existente de USD 0,25 y sin reservas pendientes. No se aumentó el límite ni se repitió la consulta pagada. Tampoco se alcanzaron las otras dos pruebas previstas de folio/caja y captura. La interfaz actual no acredita un selector de adjuntos; la API admite una imagen autenticada.

## Cambio propuesto

Una pregunta explícita de uso, sin incidente informado ni diagnóstico previo, puede devolver de uno a seis pasos visibles. Si hubo lecturas, una revisión independiente debe respaldar cada paso mediante una cita literal de documentación o interfaz realmente leída. La carga de revisión está acotada. No recibe herramientas ni puede ejecutar operaciones.

Los errores reales, resultados de pago inciertos y propuestas técnicas conservan el diagnóstico y su revisión. Se rechazan guías sin evidencia, citas inventadas, afirmaciones de operaciones realizadas y revisiones denegadas. La revisión comparte instalación, intento, contadores y registros persistentes de consumo con la consulta; no reinicia ni amplía el presupuesto.

La guía versionada de recepción reduce la necesidad de explorar código para preguntas habituales. Describe el recorrido ficticio comprobado y conserva las advertencias operativas sobre pagos inciertos y diferencias de caja.

## Validación y límites

Pasaron cinco pruebas unitarias y 29 pruebas del SDK real con PostgreSQL 18 descartable y proveedor simulado, incluidos privacidad, límites diarios y por intento, idempotencia, incidentes y aprobación de cambios. Pasaron tipos estrictos y compilación del paquete.

En el momento de esta validación inicial, la rama aún no se había publicado en el PMS ni en el asistente activo y faltaba la aceptación real. La actualización del 23 de diciembre distingue las pruebas posteriores de las todavía pendientes. No se acreditan resultados reales mediante las pruebas simuladas ni se modifican datos de huéspedes o movimientos financieros para probar una respuesta.
