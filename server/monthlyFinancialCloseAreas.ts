import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "./db";
import { canonicalClose, type CloseSection, type CloseRanking, type CloseMetric } from "@shared/monthlyFinancialClose";
import { purchaseReportTotals } from "@shared/purchase-invoice-report";
import { lodgingByRoomType, type loadLodging } from "./reports/lodging";
import { restaurantDishRanking, spaTreatmentRanking, eventTypeRanking, expenseDepartment, expenseDepartments } from "./reports/areaRankings";
const money = (v: unknown) => {
 const n=Number(v ?? 0);
 if(!Number.isFinite(n)) throw Error("Importe de origen inválido");
 return (Math.round((n+Number.EPSILON)*100)/100).toFixed(2);
};
const metric=(key:string,label:string,value:unknown,unit:CloseMetric["unit"]="money"):CloseMetric =>
 ({key,label,value:unit==="money"?money(value):String(value ?? 0),unit});
const rank=(id:string,label:string,quantityLabel:string,amountLabel:string|null,criterion:string,rows:CloseRanking["rows"]):CloseRanking =>
 ({id,label,quantityLabel,amountLabel,criterion,rows:rows.sort((a,b)=>a.id.localeCompare(b.id))});
function source(id:string,label:string,date:string,amount:unknown,status:string,details:Record<string,unknown>){
 const base={id,label,date,amount:money(amount),status,details};
 return {...base,fingerprint:createHash("sha256").update(canonicalClose(base)).digest("hex")};
}
/** Normalized purchases come from the close's existing assigned-period projection.
 * One recorded account classifies each document once; no inferred cost-center split. */
export function monthlyExpenseSections(purchases:any[],to:string):CloseSection[]{
 const groups=new Map<string,any[]>();
 for(const p of purchases){
  if(p.estado==="anulado" || p.tipo_comprobante==="RETENCION") continue;
  const key=expenseDepartment(p.account_code);
  if(!groups.has(key)) groups.set(key,[]);
  groups.get(key)!.push(p);
 }
 return [...expenseDepartments.map(d=>({id:d.id,label:d.nombre})),{id:"shared",label:"Generales / sin asignación"}].map(dept=>{
  const docs=(groups.get(dept.id)??[]).sort((a,b)=>String(a.id).localeCompare(String(b.id)));
  const totals=purchaseReportTotals(docs);
  return {id:"expense-"+dept.id,label:dept.label,
   criterion:"Compras por período asignado, clasificadas una sola vez por la cuenta guardada y los mismos prefijos de Costos por Departamento. Neto documental de la carga PMS (B/C puede ser importe final); IVA separado. NC restan una sola vez. No representa consumo económico, pago ni ganancia del área.",
   metrics:[metric("net","Neto documental de compras",totals.neto),metric("vat","IVA documental",totals.iva),metric("total","Total documental",totals.total)],
   rankings:[rank("purchases","Compras de mayor importe","Documentos","Neto documental",
    "Orden por neto documental. Las notas de crédito conservan su signo; el Excel incluye todos los documentos y sus importes.",
    docs.map(p=>({id:String(p.id),label:[p.proveedor_nombre||"Proveedor sin nombre",p.account_name||"Sin concepto",p.numero_comprobante].join(" · "),quantity:"1",amount:money(purchaseReportTotals([p]).neto)})))],
   evidence:docs.map(p=>source("purchase:"+p.id,p.proveedor_nombre||"Proveedor",String(p.fecha_emision||to).slice(0,10),purchaseReportTotals([p]).neto,p.estado||"",{
    documentId:p.id,account:p.account_code,concept:p.account_name,number:p.numero_comprobante,period:p.periodo,net:p.monto_neto,total:p.monto_total,type:p.tipo_comprobante
   })),
   warnings:dept.id==="shared"?["Los importes generales o sin cuenta de área no se reparten entre sectores."]:[],
  };
 });
}
export async function monthlyAreaSections(from:string,to:string,lodging:Awaited<ReturnType<typeof loadLodging>>,purchases:any[]):Promise<CloseSection[]> {
 const [types,dishes,treatments,eventTypes,packages,spaLines,orders]=await Promise.all([
  lodgingByRoomType(lodging),restaurantDishRanking(from,to,true),spaTreatmentRanking(from,to,true),eventTypeRanking(from,to,true),
  db.execute(sql`SELECT r.id,r.hospitality_package_id AS package_id,COALESCE(p.name,'Paquete sin catálogo') AS name,r.total_room_amount,r.check_in_date::text
    FROM reservations r LEFT JOIN packages p ON p.id=r.hospitality_package_id
    WHERE r.check_in_date BETWEEN ${from}::date AND ${to}::date AND r.status IN ('checked_in','checked_out') AND r.hospitality_package_id IS NOT NULL ORDER BY r.id`),
  db.execute(sql`SELECT i.id,i.description,i.quantity,i.subtotal,a.appointment_date::text
    FROM spa_account_items i JOIN spa_accounts c ON c.id=i.account_id JOIN spa_appointments a ON a.id=c.appointment_id
    WHERE a.appointment_date BETWEEN ${from}::date AND ${to}::date AND a.status='completed' AND c.status='closed' AND i.item_type='treatment' ORDER BY i.id`),
  db.execute(sql`SELECT o.id,o.total,COALESCE((SELECT s.advance_applied FROM restaurant_event_services s WHERE s.order_id=o.id),0) AS advance_applied
    FROM restaurant_orders o WHERE o.status='closed' AND DATE(o.closed_at) BETWEEN ${from}::date AND ${to}::date ORDER BY o.id`)
 ]);
 const group=(rows:any[],id:(r:any)=>string,label:(r:any)=>string,qty:(r:any)=>number,amount:(r:any)=>number|null)=>{
  const map=new Map<string,{id:string;label:string;quantity:number;amount:number|null}>();
  for(const r of rows){const key=id(r),a=amount(r);let item=map.get(key);
   if(!item){item={id:key,label:label(r),quantity:0,amount:a===null?null:0};map.set(key,item);}
   item.quantity+=qty(r);if(a===null)item.amount=null;else if(item.amount!==null)item.amount+=Math.round(a*100);
  }
  return [...map.values()].map(r=>({...r,quantity:String(r.quantity),amount:r.amount===null?null:money(r.amount/100)}));
 };
 const packageRows=group(packages.rows as any[],r=>r.package_id,r=>r.name,()=>1,r=>r.total_room_amount===null?null:Number(r.total_room_amount));
 const treatmentRows=(treatments.rows as any[]).map(r=>({id:r.tratamiento,label:r.tratamiento,quantity:String(r.cantidad),amount:null}));
 const spaRows=group(spaLines.rows as any[],r=>r.description,r=>r.description,r=>Number(r.quantity),r=>Number(r.subtotal));
 const dishRows=(dishes.rows as any[]).map(r=>({id:r.id,label:r.plato,quantity:String(r.cantidad_vendida),amount:money(r.ingresos)}));
 const eventLabels:Record<string,string>={corporate:"Corporativo",social:"Social",wedding:"Casamiento",birthday:"Cumpleaños",conference:"Conferencia",other:"Otro"};
 const eventRows=(eventTypes.rows as any[]).map(r=>({id:r.event_type,label:eventLabels[r.event_type]||r.event_type,quantity:String(r.cantidad),amount:money(r.total)}));
 const orderTotal=(orders.rows as any[]).reduce((s,r)=>s+Math.round((Number(r.total)+Number(r.advance_applied))*100),0)/100;
 const area=(id:string,label:string,criterion:string,metrics:CloseMetric[],rankings:CloseRanking[],warnings:string[]=[]):CloseSection=>({
  id:"area-"+id,label,criterion,metrics,rankings,warnings,
  evidence:rankings.flatMap(r=>r.rows.map(row=>source(r.id+":"+row.id,row.label,to,row.amount??0,"aggregate",{ranking:r.id,...row}))).sort((a,b)=>a.id.localeCompare(b.id))
 });
 const sections=[
  area("lodging","Recepción / Alojamiento",lodging.methodology,[
   metric("nights","Noches de habitación ocupadas",lodging.summary.roomNights,"count"),metric("occupancy","Ocupación",lodging.summary.occupancy.toFixed(1),"percent"),
   metric("revenue","Producción de alojamiento",lodging.summary.revenue),
  ],[
   rank("room-types","Categorías de habitación","Noches de habitación","Producción de alojamiento","Mismas noches realizadas y precios guardados del reporte de alojamiento; salida excluida. No incluye proyección.",types.filter(r=>r.nochesOcupadas>0).map(r=>({id:r.id,label:r.tipo,quantity:String(r.nochesOcupadas),amount:money(r.ingresos)}))),
   rank("packages","Paquetes utilizados","Estadías iniciadas","Alojamiento guardado","Una estadía con paquete por reserva alojada que inicia en el mes. El importe es su alojamiento guardado de la estadía completa; no el precio de catálogo ni una venta adicional. No se reparte en Restaurant o SPA.",packageRows),
  ],[
   ...(lodging.summary.missingRateNights?["Hay noches sin importe confiable: la producción es parcial."]:[]),
   "La capacidad usa el inventario operativo actual y sus bloqueos; no reconstruye altas y bajas históricas.",
   "Los gastos de Housekeeping, Mantenimiento y generales se consultan por separado; no se imputan automáticamente a Recepción.",
   ...(packageRows.length?["Paquetes: este ranking comercial usa fecha de ingreso, no las noches devengadas del mes. No sumar sus importes a la producción."]:[]),
  ]),
  area("restaurant","Restaurant","Órdenes cerradas durante el mes, mismo importe del reporte de ingresos de Restaurant, con anticipos aplicados. Ranking sobre líneas guardadas y no canceladas; no utiliza precios del menú actual.",[
   metric("orders","Órdenes cerradas",orders.rows.length,"count"),metric("revenue","Ventas de órdenes cerradas",orderTotal),
   metric("average","Venta promedio por orden",orders.rows.length?orderTotal/orders.rows.length:0),
  ],[rank("dishes","Platos y bebidas","Unidades","Subtotal de líneas","Misma fuente del reporte de platos con filtro explícito de órdenes cerradas y líneas no canceladas. Subtotales guardados antes de descuentos generales o ajustes de la orden; pueden diferir del total vendido.",dishRows)],[
   "Los subtotales por plato no reconstruyen devoluciones fiscales ni distribuyen descuentos generales. Las NC se muestran en Facturación.",
  ]),
  area("spa","SPA","Tratamientos completados por fecha de atención. Cuentas cerradas de esos turnos para importes de servicios guardados. Los cobros se muestran por separado en Caja y en el reporte gerencial.",[
   metric("completed","Tratamientos realizados",treatmentRows.reduce((s,r)=>s+Number(r.quantity),0),"count"),
   metric("recorded-services","Servicios en cuentas cerradas",spaRows.reduce((s,r)=>s+Number(r.amount),0)),
  ],[
   rank("treatments","Tratamientos realizados","Turnos completados",null,"Solo completados, misma fuente del reporte SPA con estado explícito. No valora turnos con precios actuales.",treatmentRows),
   rank("spa-services","Servicios registrados","Unidades en cuentas","Subtotal guardado","Líneas de tratamiento en cuentas cerradas de turnos completados. No incluye ventas anticipadas sin prestar, productos ni precios de catálogo.",spaRows),
  ],["Los turnos de paquetes o sin cuenta cerrada pueden figurar en cantidad sin un importe independiente. La cobertura de cuentas no equivale al total de ventas o cobros del SPA."]),
  area("events","Eventos","Eventos completados o facturados que comienzan en el mes, misma fuente por tipo del reporte de Eventos con estado explícito. Importe contratado guardado; no equivale a facturación fiscal o cobros del mes.",[
   metric("completed","Eventos realizados / facturados",eventRows.reduce((s,r)=>s+Number(r.quantity),0),"count"),
   metric("contracted","Importe contratado",eventRows.reduce((s,r)=>s+Number(r.amount),0)),
  ],[rank("event-types","Tipos de eventos","Eventos","Importe contratado","Por fecha de inicio, estados completado o facturado. Cancelados, tentativos y confirmados sin finalizar quedan fuera.",eventRows)]),
 ];
 // Expense documents appear exactly once, merged into their recorded sector.
 sections[0].evidence.push(...(packages.rows as any[]).map(p=>source("package-stay:"+p.id,p.name,p.check_in_date,p.total_room_amount,"actual",{reservationId:p.id,packageId:p.package_id,amount:p.total_room_amount})));
 sections[2].evidence.push(...(spaLines.rows as any[]).map(p=>source("spa-line:"+p.id,p.description,p.appointment_date,p.subtotal,"closed",{lineId:p.id,quantity:p.quantity,subtotal:p.subtotal})));
 const expenses=monthlyExpenseSections(purchases,to);
 for(const s of sections){
  const id=s.id==="area-lodging"?"reception":s.id.slice(5);
  const exp=expenses.find(e=>e.id==="expense-"+id);
  if(exp){s.metrics.push(...exp.metrics.map(m=>({...m,key:"purchase-"+m.key})));s.rankings!.push(...exp.rankings!);s.evidence.push(...exp.evidence);s.warnings.push(exp.criterion,...exp.warnings);}
 }
 return [...sections,...expenses.filter(e=>e.evidence.length>0 && !["expense-restaurant","expense-spa","expense-events"].includes(e.id))];
}
