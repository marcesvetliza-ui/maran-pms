import PDFDocument from "pdfkit";
import { monthlyCloseOverview, rankedCloseRows, type FinancialCloseVersion, type CloseRanking, type CloseSection } from "@shared/monthlyFinancialClose";
import { formatArgentinaDateTime } from "./utils/argentinaDateTime";
import { applyPilotPdfWatermark } from "./utils/pilotPdfWatermark";
const value=(v:string|null,unit:string)=>v===null?"Sin importe independiente":
 unit==="money"?new Intl.NumberFormat("es-AR",{style:"currency",currency:"ARS"}).format(Number(v)):
 unit==="percent"?Number(v).toLocaleString("es-AR")+"%":Number(v).toLocaleString("es-AR");
export function monthlyClosePdf(v:FinancialCloseVersion):Promise<Buffer>{
 return new Promise((resolve,reject)=>{
  const doc=new PDFDocument({size:"A4",margins:{top:85,bottom:52,left:44,right:44},bufferPages:true,compress:true,
   info:{Title:"Cierre mensual "+v.period+" · versión "+v.version,Author:"PMS · Administración",CreationDate:new Date(v.createdAt),ModDate:new Date(v.createdAt),Subject:"Versión guardada del informe mensual · ARS"}});
  const chunks:Buffer[]=[];doc.on("data",c=>chunks.push(c));doc.on("error",reject);doc.on("end",()=>resolve(Buffer.concat(chunks)));
  try {
   const width=doc.page.width-88,bottom=doc.page.height-58,navy="#17324d";
   applyPilotPdfWatermark(doc);
   const header=()=>{
    doc.fillColor(navy).font("Helvetica-Bold").fontSize(10).text("INFORME MENSUAL",44,30,{width:240,lineBreak:false});
    doc.font("Helvetica").fontSize(9).text(v.period+" · Versión "+v.version,300,30,{width:width-256,align:"right",lineBreak:false});
    doc.moveTo(44,56).lineTo(doc.page.width-44,56).strokeColor("#dbe3e9").stroke();
    doc.x=44;doc.y=85;doc.fillColor("#334155");
   };
   header();doc.on("pageAdded",header);
   const room=(height:number)=>{if(doc.y+height>bottom)doc.addPage();};
   const paragraph=(text:string,size=9,color="#475569")=>{
    doc.font("Helvetica").fontSize(size).fillColor(color);
    const height=doc.heightOfString(text,{width,lineGap:3});
    if(height<bottom-85)room(height+10);
    doc.text(text,{width,lineGap:3});doc.moveDown(0.6);
   };
   const heading=(text:string)=>{room(60);doc.font("Helvetica-Bold").fontSize(18).fillColor(navy).text(text,{width});doc.moveDown(0.5);};
   const metrics=(rows:Array<{label:string;value:string;unit:string}>)=>{
    for(let i=0;i<rows.length;i+=2){room(80);const y=doc.y;
     rows.slice(i,i+2).forEach((m,j)=>{
      const x=44+j*(width+12)/2,w=(width-12)/2;
      doc.roundedRect(x,y,w,69,7).fill("#f1f5f9");
      doc.font("Helvetica").fontSize(9).fillColor("#475569").text(m.label,x+12,y+10,{width:w-24});
      doc.font("Helvetica-Bold").fontSize(15).fillColor(navy).text(value(m.value,m.unit),x+12,y+34,{width:w-24});
     });doc.x=44;doc.y=y+82;
    }
   };
   const ranking=(r:CloseRanking)=>{
    room(90);doc.font("Helvetica-Bold").fontSize(12).fillColor(navy).text(r.label,{width});doc.moveDown(0.4);
    paragraph(r.criterion,8);
    if(!r.rows.length){paragraph("Sin registros para este criterio.");return;}
    for(const by of (r.id==="purchases"?["amount"]:r.amountLabel?["quantity","amount"]:["quantity"]) as Array<"quantity"|"amount">){
     room(55);doc.font("Helvetica-Bold").fontSize(9).fillColor(navy).text("TOP 5 · "+(by==="quantity"?r.quantityLabel:r.amountLabel),{width});doc.moveDown(0.6);
     const tableHead=()=>{room(42);const y=doc.y;
      doc.font("Helvetica-Bold").fontSize(8).fillColor("#64748b").text("Concepto",44,y,{width:270});
      doc.text(r.quantityLabel,315,y,{width:70,align:"right"});
      if(r.amountLabel)doc.text(r.amountLabel,392,y,{width:doc.page.width-436,align:"right"});
      doc.x=44;doc.y=y+28;
     };
     tableHead();
     for(const [i,row] of rankedCloseRows(r,by).entries()){
      const label=(i+1)+". "+row.label;
      doc.font("Helvetica").fontSize(9);
      const h=Math.max(28,doc.heightOfString(label,{width:260,lineGap:2})+12);
      if(h>bottom-130){
       paragraph(label);paragraph(r.quantityLabel+": "+value(row.quantity,"count")+(r.amountLabel?" · "+r.amountLabel+": "+value(row.amount,"money"):""));continue;
      }
      if(doc.y+h>bottom){doc.addPage();doc.font("Helvetica-Bold").fontSize(11).text(r.label+" · continuación",{width});doc.moveDown();tableHead();}
      const y=doc.y;
      doc.font("Helvetica").fontSize(9).fillColor("#334155").text(label,44,y,{width:260,lineGap:2});
      doc.text(value(row.quantity,"count"),315,y,{width:70,align:"right"});
      if(r.amountLabel)doc.text(row.amount===null?"Sin importe":value(row.amount,"money"),392,y,{width:doc.page.width-436,align:"right"});
      doc.moveTo(44,y+h-5).lineTo(doc.page.width-44,y+h-5).strokeColor("#e2e8f0").stroke();
      doc.x=44;doc.y=y+h;
     }
     doc.moveDown(0.8);
    }
   };
   heading("El mes de un vistazo");
   paragraph(v.payload.provisional?"Revisión provisoria · mes en curso o futuro":"Revisión de un mes finalizado",10,navy);
   paragraph("Revisó "+v.createdBy+" · "+formatArgentinaDateTime(v.createdAt));
   metrics(monthlyCloseOverview(v.payload));
   paragraph("Facturación, producción y cobros son lecturas diferentes. No se suman entre sí. Compras documentales no equivalen a pagos ni a un costo económico completo.");
   if(v.payload.comparison){heading("Respecto del mes anterior");paragraph(v.payload.comparison.period+" · versión "+v.payload.comparison.version);
    for(const m of v.payload.comparison.metrics)paragraph(m.label+": "+value(m.previous,m.unit)+" → "+value(m.value,m.unit));
   }else paragraph("Comparación mensual disponible cuando existen dos meses finalizados con versiones y criterios comparables.");
   const sections=v.payload.sections.filter(s=>s.id.startsWith("area-")||s.id.startsWith("expense-"));
   for(const s of sections){doc.addPage();heading(s.label);paragraph(s.criterion);metrics(s.metrics);
    for(const r of s.rankings??[])ranking(r);
    if(s.warnings.length){room(55);doc.font("Helvetica-Bold").fontSize(11).text("Observaciones del área",{width});doc.moveDown();s.warnings.forEach(w=>paragraph("• "+w,8));}
   }
   doc.addPage();heading("Lecturas administrativas");
   paragraph("Indicadores de control de esta misma versión. El detalle completo de registros está disponible en Excel y en el respaldo del informe.");
   for(const s of v.payload.sections.filter(s=>!s.id.startsWith("area-")&&!s.id.startsWith("expense-"))){
    room(65);doc.font("Helvetica-Bold").fontSize(12).fillColor(navy).text(s.label,{width});doc.moveDown(0.5);
    paragraph(s.criterion,8);
    for(const m of s.metrics)paragraph(m.label+": "+value(m.value,m.unit),9);
    s.warnings.forEach(w=>paragraph("• "+w,8));
   }
   doc.addPage();heading("Observaciones de la revisión");
   paragraph(v.note||"Sin observaciones adicionales.",10);
   if(v.reason){heading("Motivo de esta versión");paragraph(v.reason);}
   paragraph("Huella del informe: "+v.fingerprint,8);
   paragraph("Documento generado exclusivamente desde la versión guardada. Las correcciones posteriores se consultan comparando versiones y no cambian este informe.",8);
   const pages=doc.bufferedPageRange();
   for(let i=pages.start;i<pages.start+pages.count;i++){doc.switchToPage(i);
    // Footers live below the content margin. Temporarily free that strip so
    // PDFKit does not move the footer onto a new page while stamping it.
    const marginBottom=doc.page.margins.bottom;doc.page.margins.bottom=0;
    doc.font("Helvetica").fontSize(8).fillColor("#64748b").text(v.period+" · v"+v.version+" · ARS",44,doc.page.height-33,{width:width/2,lineBreak:false});
    doc.text("Página "+(i-pages.start+1)+" de "+pages.count,44+width/2,doc.page.height-33,{width:width/2,align:"right",lineBreak:false});doc.page.margins.bottom=marginBottom;}
   if(doc.bufferedPageRange().count!==pages.count)throw Error("El pie agregó páginas al informe");
   doc.end();
  }catch(error){doc.destroy();reject(error);}
 });
}
