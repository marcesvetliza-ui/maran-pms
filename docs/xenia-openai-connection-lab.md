# Conexión OpenAI de Xenia mediante GitHub

Esta comprobación permite continuar desde GitHub cuando el chat no puede aplicar la configuración de Codex Cloud. Sólo realiza un GET a los metadatos de `gpt-6.2-sol`. No envía consultas al modelo, inicia el asistente, consulta el PMS ni despliega código.

## Preparar la credencial

1. En el repositorio `marcesvetliza-ui/maran-pms`, abrir **Settings → Environments**.
2. Crear o abrir el entorno **xenia-asistente-lab**.
3. En **Environment secrets**, agregar **XENIA_LAB_OPENAI_API_KEY** y pegar allí la clave de proyecto que se creó para Xenia. No se escribe en archivos, mensajes, logs ni campos del formulario de ejecución.

El secreto guardado en la bóveda de Codex no se transfiere automáticamente a GitHub. No es necesario crear otra clave si se conserva el valor en un gestor seguro. No se cambian los secretos de Railway o del PMS.

## Ejecutar

Abrir **Actions → Verificar revisión publicada en Xenia → Run workflow**, elegir la rama **lab/xenia-openai-connection-20261207** y ejecutar. El nombre del workflow coincide con uno ya registrado en `main`, para poder seleccionarlo sin fusionar la rama de laboratorio en producción. Esta variante preserva la verificación de revisión para las otras ramas; en la rama de laboratorio sólo ejecuta el job **Conexión OpenAI de Xenia — sin inferencia**.

No hay inputs que admitan claves ni URLs. La credencial sólo se monta en el paso que hace el GET. No se instalan paquetes ni se ejecutan scripts de instalación con la credencial disponible. El token GitHub es de lectura y el checkout no conserva sus credenciales.

## Interpretar el resultado

- `authenticated_model_metadata_visible`: la credencial permite consultar esos metadatos. No prueba inferencia, tarifa, cobertura del beneficio ni calidad.
- `not_configured`: falta el secreto del entorno **xenia-asistente-lab**.
- HTTP 401: revisar la credencial.
- HTTP 403: revisar permisos del proyecto y lectura de modelos.
- HTTP 404: no se pudo verificar el modelo mediante esa consulta.
- HTTP 429 u otro fallo: no se reintenta automáticamente.

Se imprime un resultado acotado en los logs y el resumen de GitHub, sin claves ni cuerpos de error del proveedor. La prueba de autenticación tiene **cero generaciones**; no establece todavía un presupuesto de inferencia.

## Antes del ensayo del asistente

Mantener el piloto y la referencia original. El prototipo del SDK oficial sigue siendo una entrega independiente; esta comprobación sólo prepara la conexión. El saldo de la organización no implica que cualquier ruta esté cubierta: el beneficio documentado excluye Codex mediante claves API. Debe verificarse la elegibilidad de la variante antes de consumir créditos.

Antes de habilitar inferencia real, conectar el registro persistente de consumo, confirmar el tope global y por intento, y probar el bloqueo de nuevas llamadas y la pausa por uso incierto. Los US$10 para el ensayo siguen propuestos; guardar la clave y comprobar metadatos no autoriza su gasto. No se deben publicar consultas del hotel, rúbricas privadas ni credenciales en el repositorio público.
