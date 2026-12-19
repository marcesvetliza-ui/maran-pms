# Perfiles operativos por establecimiento

La central reutiliza los identificadores y nombres del catálogo común de Maran. Conserva recepción, responsable y consulta, y permite preparar perfiles adicionales por propiedad. El nombre, diseño, datos y configuración siguen perteneciendo a cada establecimiento. Esta entrega no habilita el asistente ni el seguimiento comercial en Maran.

## Disponibilidad y alcance

El catálogo ofrece catorce perfiles de personal. No permite asignar por este formulario los accesos de propietario, administrador de plataforma ni administrador del cliente. Estos últimos conservan sus procedimientos específicos.

La instalación de ensayo puede anunciar siete perfiles nuevos cuando sus módulos estén preparados: jefe de recepción, ama de llaves, housekeeping, mantenimiento, responsable de área, responsable de administración y comercial. Restaurante, spa, eventos y depósito permanecen pendientes hasta que sus módulos y su aceptación estén preparados. Una opción pendiente se muestra deshabilitada; al seleccionar varios hoteles el perfil debe estar disponible en todos.

La disponibilidad procede del anuncio autenticado del PMS de esa propiedad, con su identidad, revisión y runtime verificados. La selección del navegador no concede una capacidad por sí misma. La central exige esa disponibilidad dentro de la transacción de alta o asignación. Los tres perfiles generales siguen disponibles para las instalaciones anteriores.

## Preparación explícita

`XENIA_PMS_OPERATIONAL_PROFILES_ENABLED` tiene valor predeterminado `false`. Requiere la propiedad `custom`, validación comercial y operaciones habilitadas. Cada perfil adicional depende además de sus módulos locales. No se habilitan proveedores, facturación ni módulos ajenos a esta preparación.

Sobre una propiedad existente, después de una copia reciente:

```sh
node dist/xenia-pms/operational-profiles.js
node dist/xenia-pms/operational-profiles.js --apply --confirm-property UUID_DE_ESTA_PROPIEDAD
```

El primer comando revisa sin modificar. El segundo comprueba el UUID, la identidad de instalación, las dependencias físicas, el modelo común y el estado de recuperación. Las concesiones iniciales proceden del catálogo común, limitadas a los módulos seleccionados. La entrada del área de mantenimiento se concede localmente a su perfil al preparar esta propiedad. No cambia los permisos existentes de Maran ni los roles generales del ensayo.

El registro `xenia_pms.operational_profiles_schema` conserva la versión y huella de la preparación. Las marcas de concesión se escriben una sola vez: repetir la preparación no restaura un permiso retirado. Un cambio incompatible de capacidades o huella requiere una migración explícita; el arranque ordinario sólo valida. Una propiedad nueva y vacía puede preparar sus perfiles durante el alta.

La migración 8 de la central amplía la restricción de los roles y registra las capacidades anunciadas. Mantiene los registros y huellas de migraciones anteriores. Se publica primero la central, luego se prepara la propiedad y por último se publica su PMS con la opción activa. Hasta ese anuncio sus nuevos perfiles siguen pendientes.

## Sesiones y límites

Un cambio o retiro de perfil invalida los pases y sesiones del usuario para esa propiedad. Volver a conceder el mismo perfil no revive una sesión retirada. Los accesos a otro establecimiento se conservan. Retirar una capacidad anunciada también invalida sus pases existentes.

Housekeeping ejecuta las tareas que tiene asignadas; la API común verifica el responsable incluso si se cambia una URL o un filtro. No puede asignar, inspeccionar, gestionar personal, préstamos, inventario ni consultar datos financieros. Gobernanta y el responsable de área utilizan los controles comunes de supervisión. Mantenimiento conserva sus órdenes, equipos y preventivas. Administración y comercial conservan sus módulos autorizados; comercial no recibe operaciones de Caja por pertenecer a ese perfil.

Las consultas auxiliares de habitaciones y huéspedes de las áreas se proyectan sobre los resultados de los manejadores comunes. Sólo exponen los campos operativos necesarios: no entregan documentos, contactos, importes ni notas privadas de habitación. Las rutas y pantallas ajenas al perfil permanecen bloqueadas. Los permisos locales siguen siendo la autoridad para cada operación nativa.

## Recuperación y pruebas

La copia conserva la selección de perfiles, sus permisos y el registro de preparación. Restaurar con esa selección cambiada se rechaza. Las escrituras de permisos y del registro quedan dentro de la barrera de recuperación; las sesiones anteriores siguen descartándose.

```sh
npm run check
npm run xenia:check
npm run xenia:pms:build
npm run xenia:build
npm run xenia:customers:test
npm run xenia:customers:browser
npm run xenia:pms:commercial:modules:test
npm run xenia:pms:recovery:test
npm run xenia:pms:customer:test
```

La aceptación utiliza clústeres PostgreSQL propios y un PMS compilado. Crea los colaboradores desde la interfaz de la central, ingresa mediante el canal SSO real y comprueba las vistas de cada perfil, limpieza asignada, inspección, mantenimiento, proyecciones restringidas e invalidación de sesiones. Los datos de hotel y las operaciones de pago del conjunto general son ficticios; la prueba de perfiles no contrata proveedores ni emite documentos fiscales. La publicación, copias previas y resultados sobre el ensayo accesible se registran por separado en la PR y el documento maestro.
