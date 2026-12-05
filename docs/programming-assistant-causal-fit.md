# Coherencia causal en la revisión del investigador Codex

Una explicación puede tener citas válidas y aun así describir un comportamiento distinto del que reportó el usuario. La revisión de informes Codex ahora exige contrastar la causa propuesta con los hechos relevantes del caso, además de comprobar la evidencia de código.

## Contrato de revisión

La misma llamada de revisión devuelve `causalFit`: cobertura de los hechos materiales y hasta seis comprobaciones breves. Cada comprobación cita un fragmento de una observación aportada, explica qué debería observarse si la causa fuera cierta y la clasifica como compatible, pendiente de verificar, contradicha o sin explicar.

El servidor comprueba que los fragmentos pertenezcan al relato, sus pasos, mensajes humanos, ajustes humanos o contexto visual del caso. Normaliza espacios y Unicode; no toma expectativas ni mensajes del asistente como observaciones. Esta comprobación acredita pertenencia del texto, no que los hechos hayan ocurrido ni que el revisor los haya interpretado correctamente.

Una aprobación simple no puede imponerse a una contradicción, un síntoma sin explicar o una cobertura declarada incompleta. El servidor rechaza ese borrador mediante el ciclo existente de una corrección y una revisión nueva. Un dato operativo pendiente sigue siendo compatible con una hipótesis acotada; no permite presentarla como causa demostrada ni recomendar reparar una causa no comprobada.

Las respuestas de revisión mal formadas o con observaciones no aportadas se rechazan como `codex_review_protocol`, conservando la contabilización de uso conocida. Las comprobaciones adicionales de evidencia literal para ajustes humanos siguen vigentes.

## Alcance

El contrato se aplica a las revisiones de informes del motor Codex y a su revisión posterior a la corrección. No agrega una llamada de evaluación separada ni modifica modelos, precios, cuotas, topes de tokens, turnos, lecturas o correcciones. Las respuestas pueden usar más texto dentro del límite existente; no se promete un costo idéntico por consulta.

No cambia el formato publicado de los diagnósticos, el esquema de base ni la revisión histórica de casos terminados. No agrega lógica específica de un módulo, una pantalla o un caso de evaluación. No ejecuta pruebas ni operaciones del hotel desde el asistente.

## Validación

Las pruebas con proveedores simulados reproducen una aprobación plana que antes dejaba pasar una explicación incompatible entre dos vistas. Comprueban la corrección seguida de una revisión independiente, el cierre ante una segunda contradicción, la pertenencia de los hechos citados, la conservación del consumo al fallar el protocolo y la aceptación de hipótesis prudentes sin evidencia inventada. Los casos son sintéticos y no prueban la calidad de una futura respuesta de un modelo real.

El recibo de la entrega distingue las pruebas locales, la CI, la publicación y el ensayo real posterior. La causa del incidente de un hotel sólo puede darse por confirmada con evidencia suficiente de ese caso.
