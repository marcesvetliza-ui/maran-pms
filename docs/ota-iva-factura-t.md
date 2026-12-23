# IVA informado por OTAs y Factura T

El precio comercial recibido y la elegibilidad fiscal son conceptos separados.
La ausencia de impuestos, incluso `taxes: []`, no acredita IVA cero ni exención.
El detalle original del canal conserva moneda, total y desglose verificable.

## Prefactura

- El folio consulta la última revisión **aplicada** con su liquidación original.
- Solo usa IVA expresamente identificado y conciliado con los importes actuales.
- Comprueba estadía, moneda, total y noches. Una modificación local incompatible
  exige confirmar nuevamente el tratamiento.
- Para USD utiliza la cotización de la liquidación original. No consulta tarifas
  ni tipos de cambio actuales. La distribución por noche conserva los centavos.
- Factura T retira el IVA acreditado en el precio; si el canal declaró IVA cero,
  conserva el importe. Los precios propios del PMS mantienen la regla vigente.
- Sin evidencia suficiente, no hay descuento automático. Recepción debe indicar
  si el importe incluye IVA 21% o ya está sin IVA, con motivo y referencia.
  Esto no reemplaza la validación de los requisitos fiscales de Factura T.

## Integridad

El servidor recalcula el importe antes de emitir y rechaza un doble descuento,
incluso desde pestañas anteriores. Genera evidencia en el JSON de ítems ya
existente: origen, motivo, operador y cantidades originales, netas y retiradas
por concepto. No admite evidencia de reintegro construida por el navegador.

El saldo recibe solamente el IVA efectivamente retirado. La cobertura impide
facturarlo otra vez. Las NC nuevas conservan la reversión correspondiente;
varias NC parciales revierten exactamente el importe original. Los reintentos
y la recuperación después de emitir reconstruyen el ajuste sin duplicarlo.
Los cobros parciales conservan la relación exacta entre su importe original,
neto e IVA, y dejan disponibles los conceptos que todavía no se facturaron.
Los comprobantes históricos sin esta evidencia conservan su tratamiento previo.

No hay migraciones nuevas, reimportación masiva ni modificación retroactiva de
reservas o comprobantes. No cambia el ambiente de ARCA ni las funciones
exclusivas de Xenia. No altera la configuración ni los importes de Booking.

## Validación reproducible

`npm run check`

`npx vitest run --config vitest.server.config.ts server/tests/tourism-vat-source.test.ts server/tests/channex-source-pricing-detail.test.ts`

`npx vitest run shared/tourismVat.test.ts client/src/components/PrefacturaDialog.factura-t.test.tsx`

`npx tsx script/test-ota-vat-isolated.mts`

La última instrucción requiere `initdb`, `pg_ctl` y `postgres` disponibles en PATH
o en `PG_BIN`. Crea un clúster descartable sin TCP y no utiliza DATABASE_URL del
entorno. Prueba rutas reales, NC parciales, saldo, rechazo de evidencia fabricada,
reintentos y una interrupción posterior a la emisión. También ejecuta las
regresiones existentes de emisión y reintegro de Factura T. Los comprobantes
son ficticios y las reservas son sintéticas; no se conecta a ARCA ni a hoteles.
