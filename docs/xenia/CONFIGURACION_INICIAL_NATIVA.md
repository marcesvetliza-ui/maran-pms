# Configurar un hotel nuevo desde las pantallas de Xenia QA

Preparado el 01/12/2026 sobre `a01a89a16eb83a6a1933acb72d8a0c20bd9b948b`. Rama aislada: `fix/xenia-room-type-setup-20261201`. El SHA de entrega y las pruebas ejecutadas figuran en su PR y recibo; escribir esta guía no acredita una publicación.

## Cambio y compatibilidad

El PMS independiente arranca deliberadamente sin habitaciones, tarifas ni reservas de ejemplo. La versión anterior permitía crear tipos por API, pero no tenía el formulario de alta en la UI. Eso dejaba vacío el selector necesario para la primera habitación.

Esta entrega agrega **Habitaciones → Nuevo tipo de habitación** y una acción inicial **Crear primer tipo de habitación**. Usa el permiso existente `api:rooms:write` y el endpoint existente `/api/room-types`. No incorpora roles ni permisos nuevos, no modifica el esquema ni repara registros históricos. Los perfiles sin ese permiso no reciben los controles de alta. Las comprobaciones del servidor se mantienen.

En el modo QA, Habitaciones tampoco consulta órdenes del módulo de Mantenimiento, que está fuera de su alcance. El comportamiento de esa consulta en una instalación normal se conserva.

## Publicar únicamente en Norte

1. Abrir **Railway → xenia-norte-pms → Settings → Source** y seleccionar `fix/xenia-room-type-setup-20261201`.
2. Conservar base, secretos, IDs, dominio, plantilla `custom` y demás variables actuales. La ficha del PMS ya existe y no se regenera para este cambio.
3. Comprobar los valores efectivos de despliegue: Dockerfile `Dockerfile.xenia-pms`; predeploy `npm run xenia:pms:setup:production`; inicio `node dist/index.cjs`; healthcheck `/healthz`. Usar los campos efectivos de Railway: indicar un archivo de configuración no demuestra que el proveedor lo esté aplicando.
4. Aplicar sólo los cambios pendientes de `xenia-norte-pms`. Esperar predeploy y despliegue correctos. No cambiar la rama de la central, Aurora, Brisa, Maran o el asistente.
5. Abrir `https://norte.qa.xeniapms.com/healthz`. Confirmar `status:ok`, el SHA de esta entrega, `template:custom`, `operationsEnabled:true` y `propertyName:Hotel Norte QA`. Los IDs deben conservarse respecto de la ficha actual.
6. Entrar desde `https://app.xeniapms.com` como `admin.norte.qa`, abrir su PMS y recargar para recibir la UI nueva.

La central puede conservar `a01a89a1`: esta entrega de interfaz mantiene el contrato de acceso, preparación y confirmación de instalación. El PMS informa su propia revisión real al iniciar. No se fusiona la rama aislada sobre una rama conectada ni se afirma que todos los servicios estén desplegados con el mismo SHA.

## Crear el tipo de habitación

En el PMS de **Hotel Norte QA**, abrir **Habitaciones → Nuevo tipo de habitación** y completar:

| Campo | Valor de prueba |
| --- | --- |
| Código | `DOB-NORTE` |
| Nombre del tipo | `Doble Norte QA` |
| Ocupación base | `2` |
| Ocupación máxima | `2` |
| Descripción | `Configuración de prueba de Hotel Norte QA` |

Pulsar **Crear tipo de habitación**. Una respuesta rechazada mantiene los datos y muestra el error. Durante el guardado se bloquea el envío repetido. Esto no agrega un protocolo de idempotencia entre recargas a las APIs existentes de catálogo; ante una respuesta de red incierta, revisar el catálogo antes de repetir un alta.

## Crear dos habitaciones

Abrir **Nueva Habitación**. Crear primero `201` y después `202`:

| Campo | Valor |
| --- | --- |
| Número de Habitación | `201` / `202` |
| Tipo de Habitación | `Doble Norte QA` |
| Camaje físico actual | `Matrimonial` |
| Camajes que admite la habitación | Marcar `Matrimonial` |
| Pax máximo | `2` |
| Piso | `2` |
| Estado | `Disponible` |

Guardar cada habitación y comprobar que ambas aparezcan al recargar.

## Crear la tarifa

Abrir **Tarifas → Nuevo Plan**:

| Campo | Valor |
| --- | --- |
| Nombre del Plan | `Tarifa Norte QA` |
| Tipo de Habitación | `Doble Norte QA` |
| Tarifa Base | `50000` |
| Moneda | `ARS` |
| 1 PAX | `50000` |
| 2 PAX | `50000` |
| Válido desde / hasta | Dejar vacíos para esta prueba |

Pulsar **Crear Plan** y comprobar su persistencia al recargar. Es una configuración ficticia de QA, sin emisión fiscal.

## Validación y límites

Las pruebas de esta entrega ejercitan el formulario, sus validaciones, la conservación de datos después de un rechazo y el bloqueo de envíos mientras hay una creación pendiente. La integración usa PostgreSQL sintético, PMS compilado y navegador real: un administrador de cliente crea un tipo, dos habitaciones y una tarifa desde sus pantallas, recarga y completa el circuito de estadía/Caja existente. También se comprueban los controles y escrituras rechazados para Sólo consulta.

El huésped y la reserva que sirven de fixtures al circuito automatizado siguen creándose por APIs autorizadas. No se presenta ese alta inicial como una prueba nativa del formulario de reserva. Las pruebas locales o de CI no acreditan un despliegue remoto; la configuración manual de Norte se registra después con Marcelo.

No se realizaron operaciones del hotel real, inferencias pagas ni reparaciones de datos. La demo comercial y su dominio siguen un seguimiento separado. El banner y los límites operativos QA permanecen vigentes.

Para volver a la versión anterior, seleccionar la rama previa sólo en Norte y conservar variables y base. La UI anterior no ofrece el nuevo formulario, pero usa los mismos registros y APIs. No se hace una migración inversa ni se borran tipos, habitaciones o tarifas.
