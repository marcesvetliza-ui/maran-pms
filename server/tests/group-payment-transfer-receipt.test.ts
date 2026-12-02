import { describe, it, expect, vi } from 'vitest';
import PDFDocument from 'pdfkit';
import { generateGroupPaymentReceiptPdf } from '../groupPaymentReceiptPdf';
describe('Comprobante del traspaso de un anticipo ya cobrado',()=>{
 it('prints the six retention names with their individual amounts',async()=>{
  const text=vi.spyOn(PDFDocument.prototype,'text');
  try {
   await generateGroupPaymentReceiptPdf({receiptNumber:2,legacyId:'taxes',group:{name:'Synthetic group'},payment:{amount:100,date:'2026-12-02',paymentMethodDetail:[{method:'transfer',amount:70}],retentionDetail:['ganancias','iibb','suss','thispys','iva','otros'].map(tipo=>({tipo,monto:5}))},roomDistribution:[]});
   const lines=text.mock.calls.map(([line])=>line);
   for(const label of ['Ganancias','IIBB','SUSS','THISPYS','IVA','Otros'])expect(lines).toContain(label+': $5,00');
   expect(lines).toContain('Transferencia: $70,00');
  }finally{text.mockRestore();}
 });
 it('presenta el anticipo existente sin mostrar otro cobro de dinero',async()=>{
  const text=vi.spyOn(PDFDocument.prototype,'text');
  try {
   const buffer=await generateGroupPaymentReceiptPdf({receiptNumber:1,legacyId:'source',group:{name:'Synthetic group'},payment:{amount:40,date:'2027-01-01',method:'transferencia',notes:'Traspaso de anticipo personal. Sin nuevo cobro.',settlementBreakdown:{documentTotal:40,appliedAdvances:40,newCollection:0}},roomDistribution:[]});
   expect(buffer.subarray(0,4).toString()).toBe('%PDF');
   const lines=text.mock.calls.map(([line])=>line);expect(lines).toContain('Cobro nuevo: $0,00');expect(lines).toContain('Anticipos aplicados: $40,00');expect(lines).not.toContain('Cobro nuevo: $40,00');
  } finally { text.mockRestore(); }
 });
});
