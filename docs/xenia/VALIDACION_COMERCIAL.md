# Validación comercial con configuración propia

`commercial_validation` permite probar reservas individuales, estadías y Caja de recepción con la configuración del establecimiento y **datos ficticios**. No habilita una instalación productiva: `readyForProduction=false`. Facturación, canales, procesadores de pago y otras integraciones externas continúan fuera de este perfil.

## Preparar una prueba

Esta validación requiere una instalación nueva `custom`, identidad y base exclusivas y un origen de pruebas como `hotel-validacion.qa.xeniapms.com`. El panel sólo permite emitirla a la administración de Xenia. Se elige **PMS independiente → Validación comercial con datos ficticios** y se usa su ficha privada al preparar el servicio. El origen HTTPS local está reservado a las pruebas descartables automatizadas.

Los modos quedan fijados tanto en el panel como en la base del PMS. No se convierte una base QA ni una preparación comercial existente cambiando variables o regenerando su ficha. Una transición productiva futura requiere su versión y migración explícitas. No es necesario crear un cliente real para validar esta base: las pruebas automatizadas crean empresas y bases descartables.

La instalación comienza sin habitaciones, tarifas, huéspedes, reservas, usuarios operativos, cajas ni conceptos de ejemplo. El administrador del cliente configura Habitaciones, Tarifas y **Preparar recepción**, y crea desde Xenia los accesos del personal a su establecimiento. En este perfil, administración configura la estructura; recepción opera estadías y Caja; consulta sólo lee. Las sesiones y permisos se comprueban contra el panel.

## Circuito de recepción

1. Preparar el nombre de la Caja de recepción y uno, dos o tres turnos diarios. Cargar los conceptos de consumo propios con sus precios.
2. Entrar con el usuario de recepción. Abrir Caja, elegir un turno previsto y cargar el fondo inicial en efectivo. La identidad del responsable la verifica el servidor, independientemente del nombre que se muestre en el formulario.
3. Crear una reserva individual, registrar el ingreso y agregar los consumos al folio. Los cobros admitidos son **efectivo y transferencia por registro manual**. Elegir transferencia registra un cobro informado por el operador; no ejecuta una transferencia bancaria.
4. Cobrar el saldo y registrar la salida. Un saldo pendiente impide cerrar la estadía.
5. Contar el efectivo y cerrar Caja. Se conservan por separado el efectivo esperado, el contado y la diferencia. El importe contado pasa como fondo al siguiente turno, que queda pendiente de toma por un operador autenticado.

Ejemplo ficticio: fondo inicial $10.000, cobros en efectivo por alojamiento y consumos $51.000: esperado $61.000. Contado $60.000: faltante $1.000, entrega al siguiente turno $60.000. Contado cero se conserva como cero; no se sustituye por el importe esperado. Las transferencias se incluyen en su total y no en el efectivo físico.

La apertura, su fondo, el cierre, la diferencia, la entrega siguiente y la auditoría se guardan en transacciones. Los reintentos con la misma operación y datos recuperan el resultado; un cambio de datos se rechaza. La pantalla conserva la identidad de una operación pendiente al recargar. Si un cobro queda esperando mientras se cierra su turno, se rechaza y revierte antes de escribirlo en el siguiente turno sin operador. Un cobro ya confirmado se puede recuperar por su identidad sin repetir el movimiento.

## Esquema y comprobaciones

La migración central versión 3 incorpora este modo sin modificar las migraciones 1 y 2, sus clientes, vínculos, claves o permisos. La preparación explícita del PMS incluye el esquema financiero ya validado y un registro de operaciones de Caja con versión y digest propios. Un digest incompatible bloquea el arranque/preparación; no repara ni elimina registros.

`GET /api/xenia/validation/cash-reconciliations/:turno` permite revisar un cierre con una sesión autorizada del mismo establecimiento. El registro guarda esperado, contado y diferencia; los detalles de auditoría y las notas conservan esa evidencia después de recargar.

Validación automatizada:

```bash
npm run xenia:pms:commercial:test
npm run xenia:pms:build
npm run xenia:pms:customer:test
```

Estas pruebas crean sus propios clústeres PostgreSQL, identidades sintéticas y navegador HTTPS local. Comprueban separación entre establecimientos, falta/sobra/cero, centavos, reintentos concurrentes, rollback, conservación de QA y de las preparaciones comerciales, permisos y revocación. No requieren ni usan una base operativa o credenciales de proveedores.

Antes de operar un cliente real todavía se deben aprobar el perfil productivo y su transición desde preparación, versiones y migraciones/reversión, restauración de datos/archivos/configuración, continuidad ante caída del panel, soporte/monitoreo y las integraciones que efectivamente se contraten. Una validación comercial aprobada es evidencia para esas etapas; no las reemplaza.

La [recuperación controlada por establecimiento](RECUPERACION_CONTROLADA.md) permite ensayar un respaldo cifrado del PMS y su traspaso a una base nueva sin recuperar sesiones viejas. También se prepararon la [recuperación del panel central](RECUPERACION_PANEL_CENTRAL.md) y los [respaldos externos automáticos](RESPALDOS_EXTERNOS.md). La conexión a un proveedor real y el ensayo de desastre con el origen perdido siguen pendientes.
