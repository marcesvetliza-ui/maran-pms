# Conciliación bancaria y de tarjetas · Maran PMS

Ruta: Administración → Conciliación (`/admin/reconciliation`).

## Alcance

Importación supervisada de CSV con encabezados, selección explícita de columnas, separadores y fechas. Se admiten importes con signo o columnas de crédito y débito; fechas civiles válidas; hasta 1.000 filas y 500.000 caracteres. Ante errores se rechaza el archivo completo. La vista previa informa cada error, nuevos movimientos y repetidos. No se conecta a los bancos ni procesa Excel binario; guardar antes como CSV UTF-8.

La cuenta es una etiqueta del extracto, no otro saldo bancario ni cuenta contable. Usar siempre la misma identificación de banco y cuenta. Este primer alcance trabaja en ARS: los movimientos canónicos de Caja no guardan moneda individual; no se infiere conversión a dólares.

La importación conserva el original, formato, usuario y fecha; puede descargarse desde Importaciones. La deduplicación considera cuenta normalizada, moneda, fecha, descripción, referencia, importe y número de ocurrencia idéntica en el archivo. Archivos repetidos o períodos solapados no crean las mismas filas nuevamente. Si dos operaciones son indistinguibles en esos campos, completar una referencia bancaria diferente; la interfaz explica esta limitación. No se deduplican solamente por importe.

## Fuentes financieras existentes

Se consultan movimientos de ingreso activos de `cash_movements` con transferencia, crédito, débito o MercadoPago. Es la misma evidencia de cobro utilizada por los informes de Caja, incluyendo sectores y anticipos; no se vuelven a sumar sus facturas o distribuciones de grupos. Se excluyen efectivo, apertura de caja, cuenta corriente, pagos anulados o vínculos no verificables y pagos de reservas que sean meras distribuciones de un pago grupal. Los vínculos duplicados ambiguos a un mismo pago y medio se dejan fuera del selector; su corrección corresponde al circuito ya existente de Caja.

Los gastos se vinculan desde `purchase_invoices` de tipo `LIQ-TARJETA` y `RESUMEN-BANCO`, sin crear otros gastos ni órdenes de pago. `monto_total` de una liquidación ya incluye las retenciones: no se suman otra vez. La interfaz distingue gastos/impuestos y créditos por retenciones; esa distinción no contabiliza un gasto adicional.

Cada confirmación aplica una parte del extracto a uno o varios cobros, menos las deducciones seleccionadas. Se trabaja en centavos enteros; la suma debe coincidir exactamente con lo que se confirma. Un cobro puede acreditarse en varias partes sin superar su importe, y varios cobros pueden compartir una acreditación. Los débitos del extracto pueden vincularse a gastos administrativos existentes. Otros débitos, transferencias internas, contracargos que todavía no tengan origen registrado o faltantes de información se dejan observados para resolver en los circuitos originales, sin inventar un movimiento compensatorio.

## Operación y continuidad

1. Importar el CSV y revisar el detalle. Confirmar después de corregir los errores.
2. Abrir el movimiento. Consultar cobros y comprobantes por fecha, referencia y tipo; las coincidencias de importe son sugerencias, no confirmaciones automáticas.
3. Seleccionar orígenes, editar importes parciales, revisar el neto y confirmar. Se conservan una instantánea de cada origen y su huella financiera.
4. Si falta evidencia, guardar una observación. No es obligatorio conciliar para cobrar, cerrar Caja, facturar o trabajar en Recepción.
5. Deshacer una vinculación requiere motivo y conserva el historial; libera sus importes para revisarlos. No anula el cobro ni el gasto.
6. Una anulación, modificación o desaparición posterior del origen marca la conciliación para revisión. El original conserva su nueva situación; los importes vinculados se reservan hasta deshacer la vinculación.
7. La exclusión de una fila es reversible y requiere motivo. No permite ocultar filas con conciliaciones activas.

Los reintentos reutilizan un UUID y el servidor comprueba su contenido bajo transacción. Los envíos inciertos de conciliación se conservan en `sessionStorage`, por usuario y movimiento, hasta consultar o completar el mismo intento; no se reenvían automáticamente. Las importaciones también reintentan el mismo cuerpo durante la sesión de la pantalla. La deduplicación de filas sigue vigente tras una recarga.

Un bloqueo transaccional propio serializa las confirmaciones y evita que dos operadores consuman dos veces un origen. No se agregan validaciones ni dependencias al flujo de Caja, reservas, facturación, RRHH o asistente. La auditoría y los vínculos se guardan juntos o se revierten juntos.

## Acceso, respaldo y verificación

Requiere ambos permisos: `sidebar:/admin/reconciliation` y `api:bank-reconciliation:manage`. Valores iniciales: admin, gerencia y responsable de Administración. Se pueden asignar a roles personalizados; las revocaciones sobreviven a los reinicios mediante el mecanismo existente de permisos. Todas las rutas requieren sesión; respuestas sin caché.

Cuatro tablas públicas de evidencia (`bank_statement_imports`, `bank_statement_lines`, `bank_reconciliations`, `bank_reconciliation_sources`) entran en el respaldo público dinámico existente. No contienen saldos operativos nuevos. Ninguna ruta escribe en pagos, Caja, facturas, documentos de compra, asientos, folios o cuentas corrientes.

Validación técnica en base local aislada con datos sintéticos. Para la primera conciliación operativa, usar un CSV acotado de Administración. Los tests cubren formatos, errores, duplicados, coincidencias con varias fuentes, parciales, concurrencia, cambios del original, permisos, reintentos, anulación de vínculos y reversión ante fallo de auditoría. También comprueban que los registros financieros originales se conservan.

## Incorporación a Maran

Funcionalidad promovida desde Xenia por indicación del usuario del 10/12/2026. Se crean únicamente las tablas y permisos propios; no se copian extractos, conciliaciones ni registros de prueba del piloto.
