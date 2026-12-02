# Cliente ocasional en Emitir Comprobante

Desde **Operaciones → Emitir Comprobante → Venta**, se puede elegir una ficha existente, **Cliente ocasional**, o Consumidor Final cuando corresponde.

1. Elegir **Cliente ocasional** e ingresar nombre o razón social, condición IVA, CUIT o DNI y domicilio si corresponde. Una fundación exenta necesita su CUIT y Factura B; no se cambia su condición fiscal para poder emitir.
2. Seleccionar los conceptos del catálogo y completar los medios de cobro. Cobros y retenciones deben sumar el total del comprobante.
3. Dejar **Guardar también como cliente** sin marcar para conservar los datos únicamente en la factura.
4. Si se quiere guardar una ficha, marcar esa opción y elegir **Empresas y organizaciones** o **Huéspedes**. Para un huésped se piden nombre y apellido explícitos, coincidentes con el receptor, y documento. El guardado respeta los permisos actuales del directorio elegido.
5. Presionar **Revisar**, comprobar los datos y confirmar la emisión.

**Cuenta Corriente requiere seleccionar una ficha guardada.** Marcar el guardado opcional no habilita una deuda a una ficha todavía no seleccionada.

El guardado se realiza al confirmar la emisión, antes de solicitar autorización fiscal. Si ARCA rechaza el comprobante, la ficha que se pidió guardar puede permanecer creada. Si el documento ya corresponde a una ficha compatible, se reutiliza sin modificarla. Si hay duplicados, inactividad o datos diferentes, la emisión se detiene con una indicación para revisar la ficha existente; no se sobreescriben datos.

Las confirmaciones repetidas conservan el identificador de la operación. Los intentos fiscales y los cobros mantienen las mismas comprobaciones y mecanismos de recuperación. Ante una autorización sin respuesta se debe recuperar el intento original, sin emitir otra factura ni volver a cobrar.

Los errores de validación se muestran junto a **Revisar**, con accesos al campo pendiente y desplazamiento automático, conservando los conceptos e importes cargados.

## Alcance técnico

La nueva entrada manual sólo se habilita para ventas directas del Centro de Comprobantes y facturas A/B y sus variantes MiPyme. No cambia los formularios de folios de reservas, grupos, SPA, notas de crédito ni comprobantes no fiscales. No requiere migraciones de esquema.

El guardado usa bloqueos transaccionales por operación y documento, y una identidad estable para el alta. La ficha resuelta se incorpora a la solicitud fiscal antes de congelarla en `billing_operations`; la recuperación comprueba la solicitud original, incluidos la modalidad ocasional y el pedido de guardado. No se omiten controles de catálogo, IVA, conciliación de cobros o autorización de ARCA.
