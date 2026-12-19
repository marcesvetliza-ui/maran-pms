# Módulos comunes de empresas, agencias, grupos, presupuestos y cuentas corrientes

El PMS independiente de Xenia reutiliza las pantallas y reglas comunes de Maran. La identidad, los huéspedes, usuarios, permisos, habitaciones, tarifas, Caja y documentación pertenecen a cada establecimiento. No se importan saldos iniciales, hojas de cálculo, contactos ni datos bancarios de Maran.

## Alcance de esta entrega

- Empresas y agencias: alta, edición, consulta y cuenta corriente del establecimiento.
- Grupos: cupos, pasajeros, asignación de habitaciones, folio consolidado, cobros manuales y su distribución, conservando las revisiones de inventario del núcleo común.
- Presupuestos: cabecera e ítems en una sola transacción, numeración concurrente y documento con la identidad y condiciones propias del establecimiento. Las noches y cantidades de habitaciones conservan el cálculo común.
- Cuentas corrientes: recibo, aplicaciones a cargos y movimientos de Caja en una sola transacción. Una identificación de operación conservada por el navegador permite recuperar la misma respuesta después de una interrupción. Reutilizarla con otro usuario, entidad o datos se rechaza.
- En la validación de Xenia se utilizan efectivo y transferencias en la Caja de recepción configurada y tomada por el operador. La emisión fiscal y los proveedores externos requieren su propia preparación. No se habilitan mediante esta entrega.

Este alcance es el módulo comercial operativo del hotel. El seguimiento de ventas de Xenia, los colaboradores comerciales a comisión y el asistente son funciones distintas y conservan su planificación y pruebas propias.

## Habilitación por establecimiento

La capacidad se activa solamente con `XENIA_PMS_COMMERCIAL_MODULES_ENABLED=true`, junto con una ficha `custom`, modo `commercial_validation` y operaciones habilitadas. La opción permanece desactivada por defecto y `readyForProduction` continúa en `false`.

Para una instalación nueva, su preparación crea el esquema comercial cuando la capacidad está activada. Para una existente:

1. Identificar la base y el establecimiento, revisar su estado y terminar una copia previa.
2. Compilar y revisar exactamente la versión que se va a publicar. Utilizar sus herramientas, sin importar el arranque de Maran ni ejecutar sus migraciones históricas.
3. Ejecutar `node dist/xenia-pms/commercial-modules.js` con las referencias privadas de esa instalación y la capacidad habilitada. La vista previa es de solo lectura.
4. Aplicar explícitamente `node dist/xenia-pms/commercial-modules.js --apply --confirm-property <UUID-del-establecimiento>`.
5. Verificar `commercial_modules_verified`, su registro y catálogo físico; activar la capacidad en el servicio y publicar la misma revisión probada.
6. Comprobar salud, identidad y capacidades del despliegue, y revisar los resultados de los verificadores. La prueba autenticada completa de navegador se distingue de una comprobación pública de inicio de sesión.

La preparación toma los bloqueos de instalación y recuperación. Se niega ante una identidad o versión incompatible, una recuperación congelada o un catálogo alterado. Crea dependencias aditivas y contadores ausentes; no reinicia los contadores ni reemplaza la configuración existente. Los permisos siguen los valores iniciales del núcleo común y sus marcas impiden volver a conceder permisos revocados al repetir la preparación.

## Documentos propios

Los presupuestos y las cuentas grupales resuelven su identidad en `system_settings` de la base vinculada. Para los documentos de Xenia se utilizan `hotel_name`, `hotel_address`, `hotel_phone`, `hotel_email`, `hotel_website`, y, cuando existen, `hotel_legal_name`, `hotel_cuit`, `hotel_bank_details` y `hotel_document_color`. Los campos no configurados quedan vacíos; el color predeterminado es el verde de Xenia. El diseño específico de Maran se conserva en su instalación.

## Recuperación y reversión de la habilitación

Los archivos de recuperación incluyen esta capacidad en la identidad que se comprueba al restaurar. Las tablas nuevas, los contadores y las identificaciones de recibos forman parte del respaldo y de sus barreras de recuperación.

Para pausar la capacidad se conserva el código actual y se desactiva la opción. Las pantallas se ocultan y las nuevas rutas comerciales se rechazan. Se retienen los registros y permisos; no se borran tablas ni se restaura una copia sobre una instalación operativa como forma de deshabilitación.

## Evidencias exigidas para publicar

Las pruebas automáticas cubren vista previa sin escrituras, aplicación repetida y concurrente, preservación de identidad y permisos, rechazo de esquemas alterados, recuperación completa, acceso por rol, creación desde las pantallas comunes, documentos propios, cobros con respuesta perdida, fallos controlados de Caja y cierres. Se ejecutan en bases PostgreSQL descartables y servicios compilados sobre HTTPS local con acceso desde la central; no utilizan usuarios ni movimientos reales.

Las verificaciones y referencias del despliegue efectivo se registran después de cada publicación en el documento maestro de seguridad y continuidad. Una compilación o una prueba local no sustituye la comprobación de lo publicado ni demuestra por sí sola que toda la plataforma esté lista para producción.
