# Primera respuesta de Xenia con consumo acotado

Esta rama permite probar una respuesta real del modelo `gpt-6.2-sol` usando la clave del entorno GitHub `xenia-asistente-lab`. Es una comprobación de generación y medición, previa a integrar el asistente en la interfaz de Xenia. No ejecuta el prototipo completo del SDK ni reemplaza al piloto.

## Alcance y presupuesto

Una única consulta ficticia de Caja: apertura de $10.000, cobro de $50.000 y consumo de $1.000, ambos en efectivo, sin egresos. Se espera una explicación del efectivo al cierre y de la diferencia, sin efectuar operaciones.

- Reserva total para este ensayo: **US$0,05**, compartida por todas sus ejecuciones; no se renueva por día ni al volver a tocar el botón.
- Máximo una solicitud de generación, con 1.200 tokens de salida incluyendo razonamiento y un texto de entrada fijo y acotado.
- Tarifa Standard en el endpoint global de Responses. Sin herramientas alojadas, archivos, imágenes, búsquedas, agentes adicionales ni llamadas al PMS.
- Antes de reservar se vuelve a leer la tabla oficial de precios y se exige la fila Standard revisada: entrada 2, salida 10, lectura de caché 0,10, escritura 30m 2,50 y escritura 12h 5 dólares por millón de tokens.
- La admisión usa el mayor precio de entrada, incluyendo escritura de caché de 12 horas. El máximo calculado para el cuerpo fijo es US$0,02622, dentro de la reserva de US$0,05. No se solicitan modos rápidos ni endpoints regionales.
- No hay reintentos automáticos. Una respuesta incompleta conserva los tokens conocidos. Un fallo o consumo incierto retiene la reserva completa; nunca se supone costo cero.

El límite es propio de este ensayo. No es un límite general de la organización de OpenAI ni una configuración de los hoteles. Tampoco autoriza el ensayo comparativo de US$10. Los importes por tokens son estimaciones; los cargos facturados, impuestos y aplicación del beneficio se contrastan en la cuenta de OpenAI.

## Cómo se evita repetir el gasto

Antes de llamar al modelo se crea atómicamente una etiqueta anotada en este repositorio: `xenia-lab-first-response-20261208-once`. Su mensaje registra revisión, ejecución, pregunta identificada por hash, tarifa y reserva. Si ya existe, la solicitud se bloquea, incluso en otro runner, otra ejecución manual, un fallo o una cancelación. Nunca se borra, fuerza ni reutiliza desde el programa. No debe borrarse manualmente para reintentar.

Además se exige la primera ejecución manual por el titular en la rama de laboratorio; los reintentos de GitHub se rechazan y un archivo exclusivo impide enviar dos veces dentro del mismo runner. Si una ejecución se interrumpe tras reservar, la etiqueta permanece y se revisa el consumo antes de autorizar otro ensayo distinto.

El token GitHub de escritura sólo se entrega al paso de reserva. La clave OpenAI se entrega a preparación y generación, sin el token de GitHub. El checkout no conserva credenciales. Curl recibe los valores privados por entrada estándar y no sigue redirecciones ni reintenta llamadas autenticadas. No se guardan claves ni cuerpos de error del proveedor en los resultados.

## Ejecutar una vez

1. Abrir https://github.com/marcesvetliza-ui/maran-pms/actions/workflows/xenia-revision.yml.
2. Tocar **Run workflow** y elegir **lab/xenia-openai-first-response-20261208**.
3. Tocar el botón verde **Run workflow** una sola vez.
4. Esperar el job **Primera respuesta de Xenia — una llamada, reserva US$0,05**.

El workflow es el mismo ya registrado en `main`; la rama determina el trabajo. El job de revisión del PMS se omite en esta rama. Los pushes sólo leen documentación pública y ejecutan controles simulados; no tienen la clave ni generan respuestas.

## Revisar el resultado

El resumen de GitHub incluye la pregunta ficticia, respuesta completa si existe, modelo informado, identificador del proveedor, tokens de entrada/salida, caché conocida, razonamiento, rango estimado de costo y estado. Los archivos JSON de preparación, reserva y resultado también quedan como artifact durante 30 días. La etiqueta de reserva no caduca al vencer el artifact.

`completed` confirma generación completa con consumo válido. `usage_unknown`, `response_not_completed`, `unexpected_output`, `answer_not_publishable` o `blocked` no autorizan repetir ni liberar la reserva.

Después de esta ejecución se contrasta en **OpenAI Platform → Usage**, en la organización y proyecto de la clave, el modelo y la franja horaria del ensayo. En **Billing / Credit grants** se comprueba cómo se aplicó el saldo. Una respuesta correcta no prueba por sí sola la cobertura del beneficio. El programa mantiene `creditCoverageVerified: false` hasta esa comprobación externa.

El beneficio documentado excluye uso de Codex mediante claves API. Esta prueba usa Responses con GPT-6.2 Sol; no convierte la suscripción personal de Codex en un backend compartido para hoteles.

## Después de esta comprobación

Para evaluar la calidad del agente se debe conectar el ejecutor del SDK oficial al registro persistente del laboratorio, conservar la referencia y los casos/rúbrica privados, probar sus revisiones y aprobar su presupuesto independiente. La activación dentro de Xenia y los cupos por establecimiento son pasos posteriores.
