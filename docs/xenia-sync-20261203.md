# Actualización del PMS de Xenia — 3 de diciembre de 2026

Esta entrega integra Maran `0a8f384064ddbc1a5a769c8da35c2e3f8d45bf2b` en el piloto
`feature/xenia-support-approval-foundation`, partiendo de
`f9b216ef14c169e88cd056099d304a1c85b7fb1b`. El destino es exclusivamente
`https://demo.maranpms.com.ar`, proyecto Railway `observant-possibility`.
La rama `main` y el servicio del hotel real quedan fuera de esta publicación.

## Integración

Se incorporan los circuitos actuales de grupos, cobros, recuperación fiscal,
cuentas corrientes, disponibilidad tras el check-out, motor propio, encuestas,
clientes ocasionales, conceptos libres, eventos de Restaurant y RRHH. No se
agregan todavía saldos de vacaciones ni reglas laborales nuevas.

Los conflictos funcionales se resuelven conservando las correcciones de Maran.
Se mantienen el chat, investigador, metadatos de ejecución, decisiones,
presupuesto y guard de revisión del evaluador del asistente de Xenia. Los
archivos del servicio del asistente coinciden con los de la base del piloto.

El filtro del usuario externo del piloto continúa antes de las rutas de negocio.
El catálogo actual admite ese rol solamente en APP_ENV=pilot. Los roles
personalizados y los permisos de RRHH se incorporan sin conceder soporte ni
revisión a otros roles por defecto.

Se conserva la política central APP_ENV y el aislamiento de datos. El envío de
encuestas incorporado por esta sincronización también aplica el bloqueo de
correo del piloto antes de consultar datos o proveedores. La confirmación PDF
compartida conserva la marca de agua del piloto.

## Validación

La comprobación local usa PostgreSQL propio, proveedores simulados y Chromium.
No requiere llamadas pagas al asistente ni operaciones del hotel. Los resultados
exactos de la integración se registran en la PR y en sus comprobaciones de CI.
Se ejecutan tipos, compilación del PMS y del asistente, interfaz, servidor,
PostgreSQL, permisos, controles de ambiente y recuperación del chat.

El workflow del asistente se ejecuta también ante cambios de las dependencias
compartidas de autenticación, permisos, rutas y esquema. Las pruebas generales
conservan los casos de recuperación fiscal del piloto y los casos operativos
actuales de Maran. Workflow Lint se verifica con Node 22, como en CI.

## Publicación

Publicar el mismo commit en PMS `maran-pms` y asistente `charismatic-wonder` del
proyecto `observant-possibility`, conservando bases, dominios y configuración.
No cambiar el presupuesto ni seleccionar una revisión nueva para la evaluación
paga. Su guard existente impide que un despliegue autorice inferencias nuevas.
Verificar los estados de Railway informados a GitHub y la revisión servida por
el dominio demo. Verificar que Maran mantenga su revisión original.

RRHH conserva su respaldo privado y su guard de escritura. Si el entorno de
Xenia aún no tiene volumen y claves propios de RRHH, se deben configurar allí
antes de cargar colaboradores; nunca se utilizan el volumen ni las claves del
hotel real. Las pruebas de RRHH usan exclusivamente identidades ficticias.

## Siguiente entrega

Vacaciones se diseñará sobre los legajos, solicitudes y permisos existentes,
cuando RRHH confirme períodos, días y saldos iniciales. No depende de la conexión
física del fichador y se revisará en otra entrega pequeña.
