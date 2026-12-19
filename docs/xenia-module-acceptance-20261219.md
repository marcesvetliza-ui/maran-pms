# Aceptación publicada y habilitación de módulos comunes

Revisión: 19 de diciembre de 2026. Maran y Xenia comparten el árbol de código `687c6f28d288c39e6763e9f0481dd33c1c6ce94a` después de PR371. Esta entrega continúa su aceptación por módulo; no acredita todavía la paridad completa.

## Prueba de la instalación publicada

Destinos exclusivos: `https://app.xeniapms.com` y `https://ensayo.qa.xeniapms.com`. Se usa el establecimiento ficticio ya existente, con las cuentas sintéticas de su propio cliente. El ejecutor no recibe conexiones de base, cuentas del propietario ni credenciales de proveedores.

La comprobación previa del 19 de diciembre verificó el acceso real desde la central, un único establecimiento accesible, identidad local y permisos del administrador. La central mantenía `04f4ce52d97a569786fdd71f9265a75afb35bac9` y el PMS `f058f5794e472dfbad28b7c4d9db85b5f5e5c8c0`, en `commercial_validation`, con `readyForProduction=false`.

Antes de operar se completó la copia nativa `f0a840c6-6dcb-4d04-a10b-29e8e6e0700f`, del 19 de diciembre a las 16:02:04 UTC, de 906 MB. Se conservaron las programaciones diaria, semanal y mensual.

El circuito utiliza una sola reserva ficticia identificable y permite continuar después de una interrupción sin duplicar sus datos. El huésped y la reserva se preparan por la API autorizada. Ingreso, consumo, cobro manual, egreso y Caja se comprueban en sus formularios reales. Se contrastan los estados persistidos, los reintentos y el alcance de recepción, consulta y administración. La aceptación termina cerrando las sesiones propias y desactivando las credenciales del ejecutor.

La primera ejecución completó ingreso, consumo, cobro y reintentos con saldo cero; rechazó previamente el egreso con saldo pendiente. El egreso y la descarga del folio también quedaron comprobados. La lectura de movimientos de Caja detectó una dependencia incondicional de `restaurant_event_collections`: ese módulo no estaba preparado en el ensayo. Esta entrega corrige el acceso compartido a la evidencia para consultar ese origen sólo cuando los movimientos realmente incluyen anticipos de eventos de restaurante. Si existe un anticipo de ese origen, su registro autorizado sigue siendo obligatorio. La corrección conserva los importes y la vinculación por identificadores exactos.

El cierre publicado del 19 de diciembre a las 16:39:34 UTC terminó con diferencia cero; el reintento devolvió el mismo cierre y el turno siguiente quedó sin operador. La revisión de su impresión detectó además un pie fijo de Maran. Esta entrega aplica la identidad propia al encabezado y al pie, incluida la impresión desde Historial, conservando los importes y el formato común. La Caja del ensayo incorpora la pestaña de Historial con el mismo componente de consulta de Maran para recuperar sus cierres después de recargar la página; sus escrituras continúan limitadas por el perfil de prueba. El resultado integral se registra después de repetir esos documentos, permisos y planilla en la revisión final. Las pruebas locales o de CI no sustituyen esa evidencia.

## Planilla diaria de Housekeeping

Se reutilizan `server/housekeepingDailyReport.ts` y `client/src/pages/housekeeping-daily-report.tsx`, los mismos de Maran. La planilla muestra entradas, salidas, habitación, camaje, cantidad de personas, horarios especiales y observaciones visibles para Housekeeping. Su consulta no incluye teléfonos, documentos, importes del alojamiento, saldos ni notas internas de otras áreas.

La capacidad por propiedad `XENIA_PMS_DAILY_REPORT_ENABLED=true` requiere `custom`, `commercial_validation` y operaciones de ensayo habilitadas. Su valor predeterminado es `false`. La API permite exclusivamente `GET` y `HEAD` de `/api/housekeeping/daily-report`, además del permiso local `sidebar:/housekeeping-daily-report`. No habilita tareas de limpieza, personal, mantenimiento ni otras rutas de Housekeeping.

La preparación explícita comprueba los tipos de las columnas usadas en siete tablas y registra `20261219-housekeeping-daily-report-v1` en `xenia_pms.daily_report_schema`. No importa datos del hotel, cambia su configuración ni ejecuta migraciones históricas de Maran. Los permisos iniciales y el grupo de navegación de reportes proceden del catálogo común para administración, gerencia y recepción. Los marcadores impiden reponer una concesión revocada.

Para una instalación existente, con su ficha propia, modelo aprobado, copia reciente y estado de recuperación habilitado:

```sh
node dist/xenia-pms/daily-report.js
node dist/xenia-pms/daily-report.js --apply --confirm-property UUID_DE_ESTA_PROPIEDAD
```

El primer comando sólo revisa. El segundo exige la propiedad exacta. El inicio de la aplicación no realiza esta preparación sobre una instalación existente: comprueba el registro aplicado. Una instalación nueva y vacía sí puede prepararlo con su capacidad habilitada. La salud comprueba el registro y las dependencias físicas; la recuperación conserva la capacidad y rechaza una configuración diferente.

La aceptación nativa comprueba datos reales de estadías ficticias en la planilla, navegación, selección de fecha, impresión, acceso de recepción y administración, denegación de consulta sin permiso y rechazo de escrituras. La recuperación se comprueba también después de actualizar el modelo antiguo del ensayo.

## Revisión de los módulos restantes

La lectura autorizada del ensayo publicado devolvió `403` para las nueve consultas siguientes. Eso prueba su restricción actual, no la ausencia de su código ni la falta de funciones en Maran.

| Área | Consulta examinada | Trabajo necesario para habilitar el módulo completo |
| --- | --- | --- |
| Planilla de Housekeeping | `/api/housekeeping/daily-report` | Preparación y capacidad de esta entrega; repetir aceptación publicada. |
| Gobernanta y limpieza | `/api/housekeeping` | Tareas, asignaciones, disponibilidad, preparaciones y permisos; comprobar el circuito completo. |
| Mantenimiento | `/api/maintenance/work-orders`, `/api/maintenance/dashboard` | Órdenes, bloqueos, preventivos por habitación, equipos y permisos específicos. |
| Reportes y administración | `/api/reports/kpis` | Dependencias por informe, autorizaciones, conciliación de resultados y exportaciones propias. |
| Inventario | `/api/inventory/items` | Proveedores, ubicaciones, producción, movimientos y preparación explícita del esquema. |
| Restaurante | `/api/restaurant/tables` | Salón, pedidos, cobros, cocina y dependencias de eventos; sus conexiones siguen siendo propias. |
| Spa | `/api/spa/services` | Agenda, profesionales, cuentas, vouchers, cobro y su integración contable. |
| Eventos | `/api/events` | Reservas, servicios, presupuestos, anticipos y cierre; separar los eventos de restaurante. |

La central actualmente asigna cinco perfiles generales (`owner`, `customer_admin`, `manager`, `reception`, `viewer`). Los perfiles específicos del catálogo de Maran requieren un tratamiento explícito en la central antes de ofrecer equivalencia completa de roles operativos. No se deben conceder permisos globales para eludir esta diferencia.

La facturación, las notas de crédito, el motor de reservas, web check-in, canales, correo y demás integraciones continúan dentro del PMS común. Su habilitación necesita pruebas y configuración propia de cada establecimiento. No se copian identidades fiscales, credenciales ni datos de Maran. El asistente integral y el seguimiento comercial de clientes y comisiones de Xenia mantienen sus pendientes propios.

## Comprobaciones reproducibles

```sh
npm run check
npm run xenia:pms:build
npm run xenia:pms:commercial:modules:test
npm run xenia:pms:recovery:test
npm run xenia:pms:customer:test
```

La regresión de Caja usa PostgreSQL temporal con `search_path` exclusivo a las tablas temporales: comprueba los pagos de hotel sin esquema de eventos, la obligación de evidencia para un evento real, sus documentos y los importes sin duplicación. La aceptación compilada incluye la lectura HTTP real de los movimientos antes de cerrar Caja.

La suite general anterior completó 2460 pruebas de cliente y 1687 de servidor, y continuaba aprobando pruebas de PostgreSQL cuando alcanzó el límite total de veinte minutos del job. Ese intento se registra como cancelado; no acredita la suite completa. El presupuesto total se amplía a 35 minutos para ejecutar todos los controles; los límites y expectativas de cada prueba permanecen iguales.
