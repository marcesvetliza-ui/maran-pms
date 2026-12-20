# Rectificación parcial de un cobro en un turno cerrado

## Uso

1. Administración abre **Facturación → Comprobantes emitidos**, busca la factura nueva y usa el lápiz de **Editar forma de pago**.
2. Selecciona el medio real y abre **Rectificar medio en un turno cerrado**.
3. Completa motivo y referencia de comprobación. **Revisar corrección parcial** consulta el historial sin modificar registros.
4. La vista previa muestra el turno propietario, importe de la factura, total del cobro, resto conservado y cambio esperado por medio. **Confirmar rectificación parcial** aplica exactamente esa revisión.
5. En **Caja → Historial**, el turno original muestra los movimientos rectificados y su historial de revisiones. El cierre original permanece conservado.

Ejemplo: factura de $49.000 que utiliza parte de un cobro de $355.656 registrado en Crédito. La rectificación clasifica $49.000 en Efectivo y conserva $306.656 en Crédito. El total recibido sigue siendo $355.656. No ingresa dinero en el turno abierto actual.

El aviso al refacturar aclara que elegir el medio de la nueva factura no corrige automáticamente el cobro en Caja. No hace falta otra factura o NC para rectificar el medio del cobro.

## Alcance y controles

- Sólo administradores autenticados pueden aplicar o deshacer. No es una acción automática de la NC ni de la refacturación.
- La factura debe usar una única aplicación de cobro conciliada, con vínculos explícitos a pago, Caja y folio. Las aplicaciones históricas totalmente acreditadas pueden conservarse si sus NC y liberaciones están conciliadas. Otras aplicaciones todavía vigentes impiden el cambio automático.
- Se conserva el pago identificado para la parte de la factura. Si sobra un importe, se desglosa en otro registro del mismo cobro, con igual fecha y turno, medio anterior y crédito disponible exacto. Las referencias originales y el historial acreditado se conservan; no se reasignan por coincidencia de importes.
- El folio, los importes fiscales, CAE, documentos originales, total cobrado, crédito disponible y cierre original deben conservarse en la misma transacción. La clasificación operativa del comprobante puede actualizarse. Las futuras NC siguen liberando los fondos de cada parte correctamente.
- La rectificación conserva antes/después, cierre original, motivo, referencia, actor, revisión y UUID. Un reintento usa el mismo UUID y no crea otro desglose. Una vista previa vencida debe revisarse nuevamente.
- No se cambia el efectivo contado ni las rendiciones. En cierres antiguos `total_cash` puede representar conteo o esperado: no se deduce un nuevo conteo ni se inventa una diferencia física. El historial distingue el esperado rectificado del cierre original.
- Se puede **Revisar cómo deshacer** desde el historial de la factura. La reversión restaura la clasificación y registra una revisión inversa. Queda bloqueada si hubo cambios posteriores de pagos, aplicaciones, documentos o folio; se comienza por la última rectificación vigente del turno.
- Cuenta Corriente, grupos, liquidaciones nuevas o el motor de financiación completo requieren sus circuitos específicos. Esta acción no emite comprobantes ni convierte deuda en dinero.

## Implementación y validación

Tabla incremental `cash_tender_rectifications`; las escrituras verifican su disponibilidad y el índice de unicidad antes de operar. Las vistas previas usan transacciones de PostgreSQL **READ ONLY / REPEATABLE READ**. La aplicación vuelve a comprobar el snapshot bajo los mismos bloqueos de folio, turno, pagos y comprobantes usados por las correcciones existentes.

Pruebas de integración por el endpoint real y su middleware de rol: vista previa sin escrituras, restricción de permisos, desglose, conservación, cadena de NC/refacturaciones, clasificación fiscal de ambas partes, NC posterior, reintentos concurrentes, rollback por falla al insertar auditoría, revisión vencida y reversión. Fixtures en un esquema privado de PostgreSQL local; nunca sobre datos del hotel.

Publicar esta funcionalidad no ejecuta rectificaciones históricas automáticamente. Cada caso requiere su revisión y confirmación administrativa.
