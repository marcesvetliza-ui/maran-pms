# Corregir o anular un cargo de Restaurante de $0

El importe actual de un cargo puede ser cero. No debe confundirse con un dato
inválido al comprobar la versión que recepción está editando o anulando.
La validación anterior exigía un importe positivo también para ese dato y para
su movimiento de folio: deshabilitaba Editar y devolvía «El importe esperado no
es válido» al intentar anular.

Se admite cero al leer y comparar el importe guardado del cargo de Restaurante,
su movimiento vinculado y la confirmación enviada por recepción. Corregir el
importe continúa requiriendo un nuevo valor positivo, descripción y motivo.
Se conservan los controles de rol, folio abierto, origen, historial fiscal,
transferencias y cambios concurrentes. Los importes negativos, incompletos o
fuera de rango siguen siendo inválidos.

Desde el Folio o la Prefactura:

- **Editar:** ingresar el importe correcto comprobado contra el consumo y un
  motivo. El cambio actualiza únicamente la imputación a habitación y su
  movimiento verificable; conserva los datos anteriores en la auditoría.
- **Anular:** indicar el motivo. El cargo queda anulado con historial; una
  imputación de cero deja los totales iguales. Los reintentos no duplican la
  anulación ni su movimiento.

Ambas acciones conservan el pedido, sus artículos, stock, pagos, facturas y Caja
de Restaurante. Los cargos antiguos sin espejo de folio mantienen ese alcance:
no se inventa un movimiento financiero. No se asigna automáticamente un precio
al pedido ni se decide por recepción si corresponde corregir o anular.

La corrección no requiere migraciones ni modifica cargos reales al publicarse.
Las pruebas de PostgreSQL cubren ambos formatos de origen, edición de cero a
positivo, anulación de cero, concurrencia, importe desactualizado, protección
fiscal y conservación de pagos y facturas de otros conceptos. Las pruebas de
interfaz comprueban el envío del importe original cero desde Folio y Prefactura.
