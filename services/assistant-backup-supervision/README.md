# Supervisión del respaldo del asistente del ensayo

Servicio separado, restringido al proyecto y entorno de Xenia, al asistente privado del establecimiento d779ecbf-b470-45e3-999f-102b1e3d7c98 y a su bucket propio de Railway. No reemplaza ni modifica la supervisión de xenia-demo o de la central.

## Comprobación

`check-once` consulta la salud del asistente y los metadatos autenticados de la ventana programada exacta (06/18 UTC). Reutiliza el validador de firmas, identidad y revisión existente. No descarga archivos de respaldo, lee conversaciones, accede a PostgreSQL, ejecuta modelos, escribe objetos ni borra copias. Una copia manual no encubre la falta de una copia programada.

El despliegue inicial se realiza desactivado, sin secretos. La activación usa referencias opacas a credenciales READ_ONLY del bucket propio y a la clave de cifrado ya custodiada. El endpoint y bucket son exactos; la región se toma de la configuración real del trabajo de copias y no se supone `auto`.

Cron cada diez minutos; treinta minutos de margen para finalizar cada copia. El aviso usa exclusivamente la ruta del operador existente y su lista de hashes autorizados. El contenido y la clave de idempotencia permanecen constantes por instalación y ventana de doce horas. Un incidente cuyo aviso fue aceptado conserva su estado de fallo, pero finaliza el proceso correctamente. Una entrega fallida o configuración inválida conserva el código de salida 1 como canal alternativo de Railway. Política de reinicio NEVER.

## Prueba del canal

`notice-test` requiere autorización literal, UUID y vencimiento futuro menor a cuatro horas, además de una comprobación real en estado current. Envía un mensaje identificado como PRUEBA mediante la misma ruta, sin alterar la evidencia ni provocar una falla real. El test tiene una clave de idempotencia propia, y las variables de autorización deben retirarse después. Una respuesta accepted del proveedor no acredita que el titular lo haya leído.

## Validación y alcance

Pruebas aisladas de identidad, permisos de destino, firmas, tamaño, cambios concurrentes, ausencia de copias, margen, idempotencia y resultado de entrega. Compilación y ejecución desactivada sin red. La comprobación real debe acreditarse después de desplegar con un verificador de Railway y registros positivos de ejecución. La recuperación nativa de la base es una etapa diferente; este monitor no la acredita.

No se cambian las versiones del PMS/asistente ni de Maran. La activación comercial y el segundo factor personal no se declaran completados por este trabajo.

## Cambio de revisión dentro de una ventana

Una actualización entre dos horarios programados puede declarar una sola ventana exacta, la revisión anterior, el instante de publicación y el slot manual exacto de la revisión nueva. Para considerarse vigente deben comprobarse ambas copias: la programada de la revisión anterior y una copia manual adicional de la nueva revisión, posterior al inicio de la publicación. Una copia manual nunca sustituye un intento programado ausente o fallido.

El monitor autentica propietario, intento y recibo con el protocolo existente, confirma la revisión realmente activa y repite las lecturas para detectar cambios. No descarga archivos de respaldo ni escribe al almacenamiento. Son diez GET de metadatos acotados durante esa transición y cinco en funcionamiento normal. La transición deja de aplicarse automáticamente en el próximo horario programado; entonces vuelve a exigirse el intento programado exacto de la revisión actual. Sus variables no permiten ampliar ese intervalo ni adoptar otro bucket o instalación.

Si falta el punto adicional, cambia su identidad, no corresponde a su intento o queda fuera de tiempo, el resultado sigue requiriendo aviso. No se modifica la evidencia antigua, no se reemplaza su recibo y no se reinicia la tolerancia de treinta minutos.
