# Publicar la base configurable en Xenia-Control

Destino: el servicio **Xenia-Control**, cuyo dominio es `app.xeniapms.com`. La rama de publicación es `release/xenia-control`, exclusiva del panel. La rama de los PMS y la del asistente piloto mantienen su fuente actual.

## Revisión antes del cambio de fuente

La entrega debe incorporarse por PR a `release/xenia-control` después de completar el trabajo **Fundamentos multihotel de Xenia** en GitHub. Ese trabajo comprueba tipos, compilación, aislamiento, permisos, formularios en navegador y el armado completo de `Dockerfile.xenia-control`. El recibo de publicación registra la PR, revisión exacta, resultado y pendientes remotos.

La base de esta rama es `8a1fa0a925f47c5f94a840faf431a8e7361e09f6`. Los cambios de la entrega se limitan al panel, su formato de borrador, pruebas y documentación. No agrega migraciones, variables ni un modo productivo del PMS.

## Paso final en Railway

1. En el proyecto de Xenia, abrir **Xenia-Control → Settings → Source**. Registrar la rama y el despliegue que están activos antes del cambio.
2. Seleccionar la rama **`release/xenia-control`**. Mantener el archivo de configuración **`/railway.xenia-control.json`**, el Dockerfile del panel, el comando de inicio y el predeploy existentes. Aplicar y desplegar únicamente **Xenia-Control**.
3. Esperar el despliegue y confirmar que su commit coincida con la revisión registrada en el recibo.
4. Comprobar que `https://app.xeniapms.com/healthz` responda `{"status":"ok"}`. Este endpoint no informa la revisión: el commit se comprueba en Railway.
5. Entrar con administración de Xenia, recargar y abrir **Administración → Base configurable**. Revisar y descargar un borrador de prueba. El usuario de un cliente conserva **Mi equipo** y no recibe la administración global.

El formulario de borrador no persiste configuraciones ni habilita módulos de los hoteles. La descarga contiene datos de planificación y puede conservarse aunque todavía no haya un hotel elegido.

## Reversión

Si el despliegue del panel falla, volver al despliegue anterior registrado en Railway o restaurar su rama de origen. Mantener sus variables y base. No requiere una migración inversa ni reconstruir fichas de conexión.

## Alcance de la aceptación

La CI y la fusión no demuestran por sí solas una publicación remota. El cambio de fuente en Railway y las comprobaciones de acceso se registran por separado. El entorno de trabajo sólo dispone de una credencial Railway para Maran; se conserva su alcance y el paso final de Xenia se aplica desde la sesión autorizada del operador.
