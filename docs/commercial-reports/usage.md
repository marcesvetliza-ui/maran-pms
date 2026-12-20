# Informes comerciales

## Alcance

Se consulta información existente. No se modifican reservas, cobros, cuenta corriente ni comprobantes. El motivo del viaje por estadía y su incorporación al formulario quedan fuera de esta entrega.

## Paquetes vendidos

En **Reportes → Comercial → Paquetes vendidos**, elegir desde/hasta y pulsar **Aplicar**. El período corresponde a la creación de la reserva en Argentina, con ambos días incluidos, según el criterio confirmado. La tabla desglosa por mes y paquete actualmente vinculado.

La unidad es una reserva/habitación con paquete, sin multiplicar por personas ni noches. Se cuentan confirmadas, pre check-in, alojadas, finalizadas y no show. Tentativas/pendientes y canceladas aparecen aparte y no se incluyen en vendidos. Una reserva de grupo cuenta por cada reserva/habitación vinculada; no equivale a una única venta comercial del grupo.

Un paquete asignado o cambiado posteriormente se informa con su vínculo actual en el mes de creación de la reserva. Los paquetes inactivos conservan su información histórica. Una mención antigua sólo en notas, sin vínculo al paquete, se informa como pendiente de vincular y no se asigna por parecido de nombre.

Esta consulta es distinta de «Paquetes utilizados» del cierre mensual, que mide estadías realizadas. No reconstruye eventos de confirmación, anulaciones o cambios históricos que no se conservaron.

## Empresas

En **Empresas → Ver detalle**, el resumen muestra cantidad de reservas creadas (con canceladas identificadas), última fecha de creación, contactos y facturación neta histórica atribuible al destinatario de los comprobantes.

La facturación es facturas + notas de débito − notas de crédito. Conserva el original fiscal al sumar su NC: no se descuenta también el importe acreditado del original. No representa cobros ni saldo pendiente. La asociación comercial de una reserva no cambia el destinatario de la factura.

Se separan producción, homologación, simulación y ambiente sin identificar; no se suman sus importes. Se excluyen borradores, cierres no fiscales y registros archivados. En documentos antiguos sin destinatario explícito, sólo se utiliza un CUIT normalizado de once dígitos que identifique una única empresa. No se atribuye por nombre o por importe. Las NC/ND sin datos propios pueden heredar el destinatario de su original vinculado.

## Segmentos

En **Reportes → Comercial → Reservas por segmento**, el período también corresponde a creación. Se excluyen canceladas del desglose y se indica cuántas fueron. Se incluyen pendientes/tentativas entre las reservas creadas: esta consulta no equivale al contador de ventas confirmadas de paquetes.

Canal y perfil son dimensiones distintas: cada tabla cuenta una vez cada reserva y suma el total. OTAs se reconocen por el origen/canal OTA antes que por una agencia financiera asociada. «Placer» y «Corporativo» proceden del perfil actual del huésped, que puede contener un valor predeterminado o cambiar; no son un motivo declarado por estadía.

Grupos, Walk-in y vínculo con empresa son modalidades que pueden coincidir, y no se suman entre sí ni con las otras tablas. Grupo se reconoce por sus vínculos sin duplicar reservas. Walk-in se reconoce sólo cuando las notas conservan la marca inicial «Walk-in». «De paso» queda como dato no registrado, sin inventar un cero.

## Exportación y consulta

Los dos informes de Reportes utilizan los controles existentes **Exportar CSV** e **Imprimir** (desde el navegador se puede guardar como PDF). El CSV incluye el período y los criterios relevantes. Si falla una consulta se muestra un error con **Reintentar consulta**, se ocultan cifras anteriores y se deshabilita la exportación hasta obtener información válida.

No se agregan permisos: Reportes requiere su permiso existente y el resumen de empresa el de Empresas.
