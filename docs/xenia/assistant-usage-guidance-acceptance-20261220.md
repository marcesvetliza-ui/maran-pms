# Guías de uso del asistente: corrección pendiente de aceptación real

El 20 de diciembre, una consulta ficticia sobre reserva e ingreso leyó código y produjo una guía. El runtime rechazó esa respuesta con el control `evidence`: exigía el recorrido de diagnóstico también para una consulta de uso. El modelo terminó en 22,608 segundos; no hubo respuesta publicada. La comprobación de aceptación falló y se conserva como tal.

La consulta liquidó ocho llamadas, con consumo interno estimado de USD 0,216375 sobre el límite diario existente de USD 0,25 y sin reservas pendientes. No se aumentó el límite ni se repitió la consulta pagada. Tampoco se alcanzaron las otras dos pruebas previstas de folio/caja y captura. La interfaz actual no acredita un selector de adjuntos; la API admite una imagen autenticada.

## Cambio propuesto

Una pregunta explícita de uso, sin incidente informado ni diagnóstico previo, puede devolver de uno a seis pasos visibles. Si hubo lecturas, una revisión independiente debe respaldar cada paso mediante una cita literal de documentación o interfaz realmente leída. La carga de revisión está acotada. No recibe herramientas ni puede ejecutar operaciones.

Los errores reales, resultados de pago inciertos y propuestas técnicas conservan el diagnóstico y su revisión. Se rechazan guías sin evidencia, citas inventadas, afirmaciones de operaciones realizadas y revisiones denegadas. La revisión comparte instalación, intento, contadores y registros persistentes de consumo con la consulta; no reinicia ni amplía el presupuesto.

La guía versionada de recepción reduce la necesidad de explorar código para preguntas habituales. Describe el recorrido ficticio comprobado y conserva las advertencias operativas sobre pagos inciertos y diferencias de caja.

## Validación y límites

Pasaron cinco pruebas unitarias y 29 pruebas del SDK real con PostgreSQL 18 descartable y proveedor simulado, incluidos privacidad, límites diarios y por intento, idempotencia, incidentes y aprobación de cambios. Pasaron tipos estrictos y compilación del paquete.

Esta rama no se publicó en el PMS ni en el asistente activo. Falta la aceptación con proveedor real y presupuesto disponible, primero de la guía de reserva/ingreso y luego de folio/caja y captura por la API existente. No se acreditan resultados reales mediante las pruebas simuladas. No se modificaron Maran, la central, datos de huéspedes ni movimientos financieros.
