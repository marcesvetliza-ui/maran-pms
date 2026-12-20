# Plan previo de instalación por establecimiento

Esta primera pieza prepara y valida un plan sin crear servicios, bases, dominios ni registros DNS. No tiene acceso a Railway, Donweb ni bases operativas. No constituye todavía un trabajador automático ni un botón de provisión del panel.

## Ejecutar

Desde la raíz del repositorio, con las dependencias existentes:

    node --import tsx script/xenia-provisioning-plan.mts services/xenia-provisioning/example.json
    node --import tsx --test services/xenia-provisioning/plan.test.ts
    node services/xenia-provisioning/build.mjs
    node dist/xenia-provisioning/plan.mjs services/xenia-provisioning/example.json

El ejemplo usa IDs y un hotel ficticios. Un resultado informa recursos propuestos, variables públicas, referencias privadas, secretos que habrá que vincular, pasos ordenados y accesos reportados como faltantes. Los campos executionSupported y readyForProduction siempre son falsos. El fingerprint sirve para revisar que el plan no cambió; no autoriza una ejecución.

La compilación incluye la dependencia de validación y apunta a Node 22. El ejecutable compilado se comprobó con el mismo ejemplo y produjo exactamente el mismo plan que la ejecución TypeScript.

## Reglas del plan

- Sólo el proyecto y entorno de Xenia; la entrada de Maran se rechaza.
- Sólo un PMS independiente nuevo de Alojamiento, con base e instancia todavía sin vincular. No convierte QA en producción ni reemplaza una instalación.
- Cada nombre de recurso incorpora el UUID completo del establecimiento. Un nombre ya existente requiere revisión; el plan no lo adopta ni lo elimina.
- La conexión debe pertenecer al mismo establecimiento y modo. El origen debe coincidir exactamente con su subdominio; una dirección privada, ajena o con credenciales se rechaza.
- La propuesta usa PostgreSQL 18 oficial, volumen inicial de 5.000 MB, acceso privado y programación nativa diaria, semanal y mensual. El ejecutor futuro deberá comprobar lo realmente provisto.
- El PMS se fija a la revisión ya validada. Conserva nombre y opciones propias de la propiedad. No hereda datos, diseño, secretos ni integraciones de otro hotel.
- El secreto de sesión debe crearse y conservarse una sola vez para esa instalación. El secreto de enlace debe proceder de su ficha actual; no se genera otra ficha para consultar el estado.
- El asistente y los proveedores de pago permanecen fuera de este alta inicial. Su activación necesita presupuesto, instancia e integración propios.
- Donweb recibe nombres completos. El destino CNAME y el TXT, si se solicita, sólo pueden proceder de la respuesta real de Railway. El plan deja esos valores vacíos y no sobrescribe registros existentes.

Los datos y las capacidades de entrada son reportes para revisión. El plan no autentica a nadie ni acredita que esos reportes sean verdaderos. Un ejecutor deberá volver a leer el catálogo autorizado y el proveedor antes de actuar.

## Lo que falta para ejecutar desde la central

1. Integrar la solicitud autorizada del panel con una cola duradera, bloqueo por establecimiento, registro de propiedad de recursos y reintentos.
2. Implementar y comprobar los adaptadores de Railway y DNS. Ninguno forma parte de esta pieza.
3. Configurar una credencial restringida al proyecto Xenia en el trabajador, separada de la central y de Maran. La conexión OAuth usada por esta sesión no se exporta ni equivale a esa credencial.
4. Confirmar una vía autorizada para DNS en Donweb. La búsqueda del directorio no encontró una conexión Donweb disponible. Mientras tanto, el DNS sigue siendo un paso manual con los valores reales del servicio.
5. Ejecutar y verificar un alta completa con PostgreSQL, despliegue fijado, HTTPS, identidad de base e instancia, acceso del cliente, copias y recuperación. La confirmación autenticada del PMS conserva la autoridad sobre el vínculo real.

La ausencia de credenciales no se presenta como el único pendiente: la cola, los adaptadores y la aceptación de ejecución siguen por implementar.
