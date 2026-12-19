import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import PDFDocument from 'pdfkit';
import { drawPropertyQuote } from '../propertyQuotePdf';

for (const name of ['Hotel Costa Norte', 'Posada Lago Propia']) test('quote PDF wraps long recipients and retains only property identity: '+name, async()=>{
 const directory=await mkdtemp(join(tmpdir(),'xenia-property-doc-'));
 try {
  const doc=new PDFDocument({size:'A4',margin:46}),chunks:Buffer[]=[];
  const finished=new Promise<Buffer>((resolve,reject)=>{doc.on('data',chunk=>chunks.push(chunk));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);});
  drawPropertyQuote(doc,{name,address:'Calle de prueba 123',contact:'reservas@example.test',legal:'Empresa Ficticia',bank:'Alias: COSTA.FICTICIA',color:'#155e63'},
   {numero:'PRES-2026-0123',para:'Cliente ficticio con una denominación extensa '.repeat(8),fechaEmision:'2026-12-19',fechaVencimiento:'2026-12-30',subtotal:'600',total:'540',descuentoGlobal:'10',notas:'Cotización de ensayo'},
   [{sector:'alojamiento',descripcion:'Habitación propia',cantidad:'2',cantidadHabitaciones:'3',precioUnitario:'100',subtotal:'600',detalle:'Desayuno incluido'}],
   'Condiciones del establecimiento. '.repeat(180));
  doc.end();const file=join(directory,'quote.pdf');await writeFile(file,await finished);
  const text=execFileSync('pdftotext',['-layout',file,'-'],{encoding:'utf8'});
  assert.ok(text.includes(name));assert.ok(text.includes('COSTA.FICTICIA'));assert.ok(text.includes('2 noches × 3 habitaciones'));
  assert.match(text,/TOTAL:\s*\$ 540,00/);assert.match(text,/No constituye una factura fiscal/);
  assert.doesNotMatch(text,/Maran|2850777|Macro|33-68110008/);
  assert.ok(text.split('\f').length>=3,'long conditions continue on another page');
 }finally{await rm(directory,{recursive:true,force:true});}
});
