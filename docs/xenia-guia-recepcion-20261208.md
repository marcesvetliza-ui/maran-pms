# Guía del asistente para Recepción

El perfil de GPT-6.2 Sol de la demo orienta con acciones visibles del PMS. La explicación principal usa lenguaje cotidiano y el próximo paso de un diagnóstico indica de uno a cuatro pasos breves: pantalla, control y resultado que observar. Los nombres de controles requieren respaldo en la conversación, captura, documentación o código leído; no se inventan recorridos.

El operador puede aportar datos visibles, como sector, nombre de mesa, número de reserva o habitación, fecha y mensaje de error. La guía no le pide IDs internos, posiciones de layout, respuestas de API, SQL ni herramientas de depuración, tampoco de forma condicional. Cuando sólo queda una comprobación técnica, se mantiene el caso para Soporte sin trasladar esa recolección al recepcionista.

La salida estructurada separa `nextStep` (guía para Recepción) de `technicalFollowUp` (detalle de verificación o propuesta técnica). Este último se conserva en el diagnóstico y en el circuito de aprobación de propuestas. La respuesta principal no lo agrega como una tarea del operador. Causa, evidencias y pruebas propuestas conservan su detalle técnico.

Antes de publicar respuestas, aclaraciones y diagnósticos, una validación acotada detecta pedidos técnicos explícitos en los campos que ve Recepción. Si los encuentra, comparte la única corrección ya disponible del intento; si persisten, el caso se conserva sin publicar esa guía. La revisión independiente recibe por separado la guía y el informe técnico para revisar claridad, respaldo de controles y alcance. El detector no demuestra por sí solo que cualquier recorrido de interfaz sea correcto.

Se mantienen GPT-6.2 Sol, el presupuesto persistente de hasta US$1 por día, 20 respuestas por usuario, 2 investigaciones por hotel y US$0,50 por intento, incluidas sus correcciones y revisiones. No se añaden reintentos HTTP ni herramientas operativas. La variante histórica del prototipo GPT-5.3-Codex conserva su formato y política.

Las pruebas usan el SDK real con proveedor simulado y PostgreSQL propio: reproducen la guía técnica que antes se publicaba, verifican su reformulación, el cierre ante repetición, la revisión de pasos vagos y la conservación de propuestas técnicas. También comprueban que los números habituales del hotel no provoquen correcciones adicionales. No consumen OpenAI ni demuestran la calidad de una respuesta real.

Después de publicar, la comprobación funcional debe abrir **una consulta nueva** en el soporte de la demo. Las conversaciones anteriores conservan su historial; el cambio de revisión o perfil requiere un caso nuevo para investigar el código actual. Usar una sola vez el caso ficticio BIS y revisar respuesta, detalle, evidencia y medidor: la guía debe permitir actuar desde la pantalla o explicar qué queda pendiente de Soporte, sin pedir datos internos ni declarar confirmada una causa que no se demostró.
