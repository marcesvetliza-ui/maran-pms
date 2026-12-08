# Soporte de Xenia y revisión humana

El agente de la demo responde consultas y ofrece pasos respaldados en las pantallas. Sólo dispone de herramientas de lectura. Nunca edita código, registra operaciones, cambia permisos o publica versiones. Una aprobación en el panel permite preparar una propuesta fuera del agente; no ejecuta ni despliega una corrección.

## Casos que requieren atención

El agente nativo deja un aviso de administración cuando un diagnóstico revisado conserva una verificación interna pendiente o propone un cambio de código. Una hipótesis conserva explícitamente la causa sin confirmar. Un cambio de código exige evidencia, propuesta técnica, pruebas propuestas y revisión independiente. Si la ejecución falla o se interrumpe, el servicio avisa sin publicar un diagnóstico inventado. La ayuda de uso que no requiere intervención técnica no genera un aviso de caso.

Cada caso tiene una sola entrada de revisión, con instalación, problema, estado de certeza, propuesta y pruebas propuestas sin ejecutar. Los seguimientos actualizan la entrada y el caso enlazado, sin reiniciar sus intentos de correo ni enviar otra notificación de caso. Las alertas de presupuesto siguen siendo independientes. El recepcionista ve que el caso quedó en la bandeja, sin que eso afirme entrega de correo.

Los revisores autorizados pueden abrir la conversación y, cuando corresponda, revisar la propuesta existente. El destino de correo es configuración del servidor; ni el chat ni el modelo pueden elegirlo. El destinatario configurado sólo se muestra a los administradores con permiso de revisión y vista global.

## Activar correo en la demo

Servicio `charismatic-wonder` del proyecto de pruebas `observant-possibility`. PMS y asistente conservan la misma revisión de `feature/xenia-support-approval-foundation`.

1. En Resend, verificar un dominio o subdominio propio de envío. Un subdominio dedicado permite conservar los registros del correo habitual. Copiar los registros DNS exactos de Resend; esperar que el estado de envío sea **Verified**. El destinatario puede seguir siendo la casilla habitual del responsable.
2. Crear una clave de Resend con permiso de envío para ese dominio. Guardarla exclusivamente en Variables del asistente, como `RESEND_API_KEY`. Nunca incorporarla al repositorio, al PMS del hotel ni al chat.
3. Configurar `SUPPORT_NOTIFY_FROM` con un remitente del dominio verificado y `SUPPORT_NOTIFY_EMAIL` con la dirección elegida por el responsable. Para incluir el resumen acotado y la propuesta técnica, configurar `SUPPORT_NOTIFY_INCLUDE_SUMMARY=true`; si se omite, el correo contiene un aviso genérico y el enlace autenticado.
4. Activar `SUPPORT_NOTIFY_ENABLED=true`, aplicar el despliegue y comprobar el destinatario visible en **Soporte del sistema → Avisos para administración**. La configuración incompleta conserva los avisos en la bandeja.
5. Pulsar una vez **Enviar aviso de prueba** con una sesión administradora. No llama a OpenAI ni usa respuestas, investigaciones o presupuesto. Comprobar el estado en el panel, el registro de Resend y la recepción en la casilla. «Aceptado por el proveedor» no demuestra llegada a la bandeja de entrada.

Al activar el correo del agente nativo o cambiar su destinatario, sólo se envían avisos creados a partir de esa activación. Los anteriores quedan en la bandeja, marcados como conservados. Reiniciar el servicio o renovar la clave de Resend con el mismo destinatario conserva esa ventana. No se eliminan casos ni se reinician cupos.

El envío usa una bandeja persistente, hasta tres intentos y una clave de idempotencia por aviso. El primer intento fija el contenido y destinatario del correo para que los reintentos sean idénticos; los seguimientos pueden actualizar el detalle en el PMS. Se omiten los avisos pendientes de casos cerrados, propuestas ya revisadas o necesidades técnicas retiradas. Durante una respuesta en curso se posterga el envío para evitar un resumen desactualizado.

## Límites y validación

Se conservan GPT-6.2 Sol, US$1 diario compartido, 20 respuestas por usuario/día, 2 investigaciones por hotel/día y US$0,50 por intento. La estimación conservadora no reemplaza la facturación de OpenAI. Los avisos y su prueba no generan llamadas al modelo.

Las pruebas usan PostgreSQL sintético y proveedores simulados: ayuda ordinaria, derivación de hipótesis, propuesta revisada, fallos e interrupciones, permisos, destinatario fijo, idempotencia, continuidad tras reinicio, activación sin reenviar históricos y cierre antes de enviar. No acreditan entrega real del correo ni la reparación de un incidente del hotel.
