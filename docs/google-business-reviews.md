# Reseñas de Google Business Profile

## Estado de la habilitación

El hotel compartió la confirmación de Google: el proyecto **989284243403** (`maran-pms-resenas`) fue aprobado para Google Business Profile API con cuota predeterminada de **300 consultas por minuto**. La cuenta administradora del perfil y el alcance OAuth `business.manage` ya se confirmaron durante la preparación.

En Railway figuran las cuatro variables `GOOGLE_BUSINESS_CLIENT_ID`, `GOOGLE_BUSINESS_CLIENT_SECRET`, `GOOGLE_BUSINESS_REDIRECT_URI` y `GOOGLE_BUSINESS_ENCRYPTION_KEY`, sin cambios pendientes de aplicar. Se comprobó su presencia, sin leer ni copiar los secretos. Esto no confirma por sí solo el contenido de la configuración ni una conexión real.

Queda verificar que las tres API estén habilitadas en el proyecto aprobado, publicar la integración, autorizarla desde la cuenta del hotel, elegir su ficha y cotejar la primera consulta de reseñas. La aprobación del proyecto y la autorización OAuth del usuario son pasos distintos. No se consultaron reseñas reales ni se publicaron respuestas durante esta preparación.

## Alcance de esta primera integración

Nueva pestaña **Reseñas → Google**. Consulta el perfil elegido por un administrador, con autor público, estrellas, comentario, fecha de publicación/actualización y respuesta del hotel ya publicada en Google. Permite recorrer todas las páginas y actualizar la consulta. El buscador de texto indica que filtra solamente la página visible.

La cuenta se autoriza mediante OAuth de Google Business Profile, con acceso permanente y PKCE. El permiso que ofrece Google es `https://www.googleapis.com/auth/business.manage`: es un permiso de administración amplio. La implementación usa únicamente consultas GET a las API de cuentas, perfiles y reseñas, además del intercambio OAuth de tokens. **No publica ni modifica respuestas, reseñas o perfiles.**

Las opiniones remotas se muestran en vivo, sin persistir su texto, nombre público, estrellas o respuestas en `guest_reviews`, sin mezclarlas con encuestas o cargas manuales ni inferir una reserva por coincidencia de nombres. Los resúmenes y el seguimiento interno actuales conservan sus fuentes actuales. No hay importación histórica, programación de consultas, mensajería, análisis por IA ni dependencia del complemento pago de Channex en esta etapa.

## Comprobaciones antes de la conexión real

1. Autorizar desde la cuenta de Google que tiene acceso de propietario/administrador al Perfil de Empresa verificado de Maran Suites & Towers. No pedir contraseña, códigos de acceso ni tokens por chat o correo.
2. Usar el cliente OAuth del proyecto aprobado **989284243403**, comprobar las API activadas y cotejar la cuota concedida en Google Cloud. El acceso al perfil y la habilitación del proyecto son requisitos distintos; ya no es necesario presentar otra solicitud de acceso para este proyecto.
3. Revisar los requisitos, términos y políticas vigentes de Google antes de la conexión real. En este entorno, `developers.google.com` sigue bloqueado por la política de red. La aprobación del proyecto y la cuota de 300 consultas por minuto constan en el correo compartido por el hotel; no se comprobaron directamente en Google Cloud ni se pudieron consultar en vivo las políticas actuales. Los enlaces oficiales quedan al final del documento para que el responsable los revise.

Mensaje para la persona que administra el perfil:

> Google aprobó el proyecto del hotel para mostrar sus reseñas dentro de Maran PMS. Cuando la integración esté publicada, abrí Reseñas → Google y autorizá la aplicación con la cuenta que administra el perfil de Maran Suites & Towers. Después elegí explícitamente la ficha del hotel. No necesitamos tu contraseña ni códigos por chat.

## Preparación de la aplicación de Google

Completar con el responsable del proyecto, después de confirmar el punto anterior:

- Verificar en Google Cloud la activación y cuota utilizable del proyecto ya aprobado. Si la cuota sigue en cero o una API no está habilitada, revisar su activación; conectar el usuario no resuelve ese estado.
- Habilitar las API necesarias: **My Business Account Management**, **My Business Business Information** y la API de reseñas de **Google My Business v4** que corresponda al proyecto aprobado.
- Preparar la pantalla de consentimiento de Google con identidad del hotel, dominio autorizado, política de privacidad y condiciones aplicables. Elegir el tipo de audiencia correcto para las cuentas que autorizarán; completar la verificación que Google requiera. El modo de prueba de OAuth puede limitar usuarios y duración de autorizaciones: no tratarlo como conexión permanente de producción.
- Crear un cliente OAuth de tipo **Aplicación web**, con URI de redirección exacta:

  `https://maranpms.com.ar/api/reviews/google/callback`

- Cargar ID y secreto de cliente **en los secretos del servidor**, sin enviarlos por el chat, sin incluirlos en el código y sin exponerlos al frontend:
  - `GOOGLE_BUSINESS_CLIENT_ID`
  - `GOOGLE_BUSINESS_CLIENT_SECRET`
  - `GOOGLE_BUSINESS_REDIRECT_URI` con la URI anterior.
  - `GOOGLE_BUSINESS_ENCRYPTION_KEY` opcional, secreto aleatorio de al menos 32 caracteres. Si no está configurado, usa `SESSION_SECRET` existente con derivación propia del módulo. No cambiar claves existentes ni rotarlas para activar esta integración: impediría abrir las credenciales ya cifradas.

El servidor requiere HTTPS y la ruta fija de callback. Nunca deriva esa URI de cabeceras de la solicitud.

## Autorización y selección

1. Usuario del PMS con `sidebar:/reviews` y `api:reviews:configure`: abrir **Reseñas → Google → Conectar con Google**.
2. Autorizar en Google con la cuenta que administra el perfil del hotel. No dar acceso a una cuenta del desarrollador por defecto.
3. Elegir explícitamente la cuenta de Business Profile y el perfil del hotel; no se elige el primer perfil ni se adivina por su nombre. La ubicación se valida contra la lista accesible desde esa cuenta antes de guardarla.
4. Consultar la primera página de reseñas. Verificar con la responsable del hotel perfil, autores, puntuaciones y fechas. Probar las páginas siguientes y cotejar el total comunicado por Google.
5. Verificar actualización de una reseña existente, una reseña sin comentario y respuestas ya publicadas. No publicar ninguna respuesta de prueba.

Las lecturas remotas requieren acceso global a Reseñas; los roles con acceso limitado a un sector no reciben automáticamente las opiniones públicas del hotel. La configuración requiere además su permiso específico. Límite local de consultas, sin reintentos automáticos ni consultas periódicas en segundo plano. Un 403 puede indicar permisos del usuario, API no habilitada o aprobación del proyecto; un 429 requiere esperar antes de consultar de nuevo.

## Datos y seguridad

- Solo se guardan el refresh token cifrado con AES-256-GCM y AAD, identificadores/título del perfil elegido, actor y fechas de conexión/última consulta.
- El access token se usa en memoria. Los estados OAuth duran diez minutos, se vinculan a la sesión del PMS, se almacenan como hash y se consumen una sola vez. El verificador PKCE queda cifrado. Reconectar/desconectar invalida estados anteriores; las respuestas concurrentes viejas no pueden restaurar credenciales eliminadas.
- Mutaciones protegidas por sesión, permisos y cabecera no simple, sin aceptar solicitudes de navegador `cross-site`. El callback valida estado/sesión y vuelve a una ruta local fija.
- Endpoints remotos fijos, nombres de recursos validados, cursores acotados y escapados, tiempo límite y tamaño máximo de respuesta. No se siguen redirecciones con credenciales.
- Respuestas API locales con `Cache-Control: private, no-store`. React Query mantiene datos solo mientras la vista los usa (`gcTime: 0`), sin persistencia del contenido remoto. No se cargan fotos/URLs de terceros desde la reseña.
- Los endpoints Google se excluyen del registro de cuerpos de respuesta. El reporte de errores elimina la solicitud sensible y las breadcrumbs de Google; las respuestas al cliente no incluyen errores crudos del proveedor.
- **Desconectar** borra localmente tokens, estados y perfil seleccionado. No revoca automáticamente la concesión remota: la persona puede quitarla también en los permisos de su cuenta de Google.

## Fuentes y verificación pendiente

- [Datos de reseñas](https://developers.google.com/my-business/content/review-data)
- [Requisitos y acceso a las API](https://developers.google.com/my-business/content/prereqs)
- [Políticas](https://developers.google.com/my-business/content/policies)
- [OAuth para aplicaciones web](https://developers.google.com/identity/protocols/oauth2/web-server)
- [Ejemplos oficiales](https://github.com/google/google-my-business-samples)
- Contratos públicos oficiales de [Account Management](https://github.com/googleapis/google-api-python-client/blob/main/googleapiclient/discovery_cache/documents/mybusinessaccountmanagement.v1.json) y [Business Information](https://github.com/googleapis/google-api-python-client/blob/main/googleapiclient/discovery_cache/documents/mybusinessbusinessinformation.v1.json), consultados en la preparación.

Las pruebas automatizadas usan respuestas simuladas y una base PostgreSQL descartable. No demuestran la aprobación de Google ni que un perfil real del hotel esté conectado. La prueba real requiere el proyecto aprobado, sus credenciales y la autorización del hotel.
