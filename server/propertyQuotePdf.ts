import type { PropertyDocumentBranding } from './propertyDocumentBranding';

const currency = (value: unknown) => Number(value || 0).toLocaleString('es-AR', {minimumFractionDigits: 2, maximumFractionDigits: 2});
/** Configurable properties use their own identity and conditions, without legacy marketing or bank details. */
export function drawPropertyQuote(doc: PDFKit.PDFDocument, brand: PropertyDocumentBranding, quote: any, items: any[], conditions: string | null) {
  const left = 46, width = 503, bottom = 770;
  const header = () => {
    doc.rect(0, 0, 595, 102).fill(brand.color);
    doc.fillColor('white').font('Helvetica-Bold').fontSize(18).text(brand.name, left, 27, {width, height: 28, ellipsis: true});
    doc.font('Helvetica').fontSize(9).text([brand.address, brand.contact].filter(Boolean).join(' · '), left, 62, {width, height: 30, ellipsis: true});
    doc.y = 120;
  };
  header();
  doc.on('pageAdded', header);
  const ensure = (height: number) => { if (doc.y + height > bottom && height < bottom - 120) doc.addPage(); };
  const text = (value: string, bold = false, size = 10) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor('#253c3d');
    ensure(doc.heightOfString(value, {width}) + 9);
    doc.text(value, left, doc.y, {width}); doc.moveDown(0.6);
  };
  text('PRESUPUESTO · ' + quote.numero, true, 15);
  text('Emisión: ' + quote.fechaEmision + (quote.fechaVencimiento ? ' · Válido hasta: ' + quote.fechaVencimiento : ''));
  text('Para: ' + quote.para, true, 12);
  const recipient = [quote.cuit && 'CUIT: ' + quote.cuit, quote.direccion, quote.contacto].filter(Boolean).join(' · ');
  if (recipient) text(recipient);
  if (quote.fechaEvento) text('Fecha: ' + quote.fechaEvento + (quote.fechaFin ? ' al ' + quote.fechaFin : ''));
  for (const item of items) {
    const quantity = Number(item.cantidad || 1), rooms = Number(item.cantidadHabitaciones || 1);
    const accommodation = item.sector === 'alojamiento';
    const detail = `${quantity} ${accommodation ? 'noches × ' + rooms + ' habitaciones' : 'unidades'} × $ ${currency(item.precioUnitario)}`
      + (Number(item.descuento) ? ` · Descuento ${item.descuento}%` : '') + ` · Subtotal $ ${currency(item.subtotal)}`;
    ensure(65);
    text(item.descripcion, true);
    if (item.detalle) text(item.detalle);
    text(detail);
    doc.moveTo(left, doc.y).lineTo(left + width, doc.y).lineWidth(0.5).stroke('#d4e3e2');
    doc.moveDown();
  }
  ensure(90);
  text('Subtotal: $ ' + currency(quote.subtotal));
  if (Number(quote.descuentoGlobal)) text('Descuento general: ' + quote.descuentoGlobal + '%');
  text('TOTAL: $ ' + currency(quote.total), true, 16);
  if (quote.notas) { text('Observaciones', true); text(quote.notas); }
  if (conditions) { text('Condiciones', true); text(conditions); }
  if (brand.bank) { text('Datos para el pago', true); text(brand.bank); }
  if (brand.legal) text(brand.legal, false, 9);
  text('Documento comercial. No constituye una factura fiscal.', false, 9);
}
