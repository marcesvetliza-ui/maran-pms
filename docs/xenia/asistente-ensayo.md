# Asistente del ensayo de Xenia

El ensayo permite consultas privadas de uso y soporte desde su propio PMS. La función permanece deshabilitada en Maran y en las demás propiedades. El motor, su base y su almacenamiento de respaldos son propios del ensayo: no se cambia la identidad ni la base de la demo anterior.

Cada petición requiere una sesión vigente verificada por la central, la misma propiedad y un perfil habilitado. La pasarela calcula el propietario de la conversación con la propiedad y el principal central. No acepta identidades, permisos de revisión, acceso global ni destinos enviados por el navegador. El perfil de consulta no puede usar el chat. Las conversaciones y sus reintentos usan identificadores únicos persistidos por el servicio; un reintento no pide una segunda respuesta para el mismo mensaje.

El asistente lee el código de la misma revisión que sirve el PMS. Da instrucciones y conserva consultas; no ejecuta cambios de datos, código, permisos o configuración. Las propuestas técnicas conservan su revisión humana en el motor y no exponen acciones de aprobación en este chat. No hay credenciales del proveedor ni de la base en el navegador. Los avisos por correo están deshabilitados en esta instancia.

La configuración permite reducir el presupuesto diario entre USD 0,10 y USD 1,00, con USD 1,00 por defecto para conservar el comportamiento anterior. El ensayo usa USD 0,25 diarios para toda la instalación. Las reservas y el consumo quedan en PostgreSQL: reiniciar el servicio o reintentar un mensaje no libera consumo incierto. Los precios se estiman de forma conservadora; el tope no sustituye los límites de la cuenta del proveedor.

Se prepara un bucket privado propio en Railway, con archivo cifrado y recibos autenticados. Su almacenamiento pertenece al mismo proveedor de infraestructura; no se debe describir como una copia independiente en Cloudflare R2. La clave se referencia desde la familia de respaldos del asistente ya custodiada. El marcador de propiedad del bucket sigue siendo obligatorio. Las copias programadas se ejecutan a las 06:00 y 18:00 UTC. Una copia manual necesita su UUID explícito, usa la fecha real y sólo se intenta una vez por fecha y UUID.

Antes de habilitarlo se deben comprobar: salud y revisión exacta, rechazo anónimo y de otra instalación, respaldo almacenado y leído de vuelta, acceso desde la pantalla real y una respuesta real dentro del presupuesto. El resultado de cada despliegue se registra en el documento maestro; esta descripción no afirma que una verificación pendiente haya pasado.
