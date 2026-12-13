# Corrección de equivalencias y recetas pendientes

Al guardar equivalencias se recalculaban todas las recetas dependientes dentro de la misma transacción. Si un artículo ya estaba pendiente por cambio de unidad y el recálculo encontraba otra equivalencia faltante —incluso en una elaboración o un ingrediente posterior—, también se deshacían las equivalencias válidas que el operador acababa de cargar. El aviso podía mostrar el ID de una receta de menú sin nombre y no existía una edición de cantidad/unidad en la tabla de ingredientes.

Ahora, para artículos que **ya están pendientes de revisión**, las equivalencias válidas se guardan aunque quede otra equivalencia faltante. La cascada de costos corre en un savepoint: si no puede completarse, se conservan todos sus costos previos y la marca de pendiente, junto con el nombre de la receta e ingrediente que falta corregir. Los errores SQL, factores inválidos y las ediciones normales de artículos no pendientes siguen rechazándose y revirtiendo la operación.

En Inventario y Recetas se puede pulsar **Revisar y recalcular costos** por artículo. En las tablas de ingredientes de platos y elaboraciones aparece **Corregir unidad** para ingredientes vinculados directamente con Inventario y usuarios con permiso de catálogo. El operador confirma cantidad y unidad; se conserva el mismo ingrediente, vínculo, receta y merma. La cantidad no se convierte automáticamente. El costo se calcula en el servidor desde el artículo, sin aceptar precios del navegador. El endpoint está limitado a la corrección temporal de catálogo o a un artículo pendiente; las elaboraciones usadas como subrecetas no se modifican desde este control.

No se cambia stock, movimientos, costos de compra ni consumos anteriores. Tampoco se reintentan automáticamente ventas pendientes. Las acciones quedan auditadas. Al terminar se actualizan las listas y el artículo abierto para retirar el aviso que ya haya sido resuelto.

## Leche y crema

- Si Inventario está en **litros** y la receta dice **unidad**, hay que decidir qué representa esa unidad: si es un envase, cargar su contenido real; si la receta debía expresar volumen, corregir solo la cantidad y unidad del ingrediente.
- Si Inventario está en **kg** y la receta consume **litros**, hace falta una equivalencia real de masa/volumen del artículo o corregir la unidad equivocada. No se presume que un litro equivale a un kilo.
- Si el aviso nombra otra receta o ingrediente, corregir esa referencia, aunque se haya iniciado la revisión desde otro artículo. Volver a pulsar **Revisar y recalcular costos** en cada artículo que siga pendiente.
- No borrar ni volver a cargar la receta completa. Ningún valor de contenido o densidad del hotel se completó automáticamente.

## Verificación

Pruebas con PostgreSQL local reproducen leche → elaboración → otra unidad incompatible; verifican guardado parcial de equivalencias, rollback completo de cascada de costos, recálculo posterior, identidad de ingrediente, stock/movimientos intactos, errores SQL no ocultos, rechazo de campos extra y permisos. Las pruebas de interfaz verifican cantidades con coma, confirmación explícita y errores legibles sin JSON crudo.
