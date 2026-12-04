# Respuestas rechazadas y consumo de la investigación

Una respuesta no utilizable del proveedor puede incluir consumo y modelo
válidos. El transporte conserva esos datos incluso si rechaza la respuesta por
estado incompleto, límite de salida, negativa, texto vacío u otro motivo
permitido. El investigador los suma una sola vez a los turnos ya completados y
registra el turno fallido. No incorpora texto parcial al historial ni publica
un diagnóstico a partir de él.

El detalle de ejecución guarda sólo un motivo enumerado, estado reconocido,
motivo de interrupción reconocido, modelo y contadores válidos. No persiste el
texto del proveedor, sus errores, una negativa literal, prompts o fuentes en
estos metadatos. El consumo monetario sigue siendo liquidado una sola vez por
la puerta de presupuesto existente; los contadores de investigación no lo
cobran de nuevo.

Si el proveedor no devuelve consumo verificable o falla la conexión, se
mantienen los contadores conocidos de los turnos anteriores y la marca de
consumo parcial. La reserva incierta y la pausa de presupuesto no se levantan
con esta corrección. El límite de tokens de la investigación sigue aplicándose
también a una respuesta rechazada que informa consumo.

Los intentos anteriores que sólo guardaron `codex_protocol` no permiten saber
retrospectivamente si se alcanzó el límite de salida, hubo una negativa o faltó
texto. No se les reconstruye un motivo, modelo o cantidad de tokens. La pantalla
habla de información ausente del registro sin atribuirle al proveedor una
omisión que el propio adaptador pudo haber causado.

Esta corrección mejora el registro del fallo; no demuestra la causa del
incidente anterior ni que un diagnóstico posterior será correcto. Las pruebas
usan proveedores simulados y PostgreSQL descartable. No se cambia el modelo,
razonamiento, límite de salida, topes por caso, cupos, dinero, reservas,
reintentos automáticos ni guardas del evaluador aislado.
