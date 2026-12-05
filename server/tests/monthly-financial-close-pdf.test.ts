import { it,expect } from "vitest";
import { monthlyClosePdf } from "../monthlyFinancialClosePdf";
import { type FinancialCloseVersion,type ClosePayload } from "@shared/monthlyFinancialClose";
import { mkdir,writeFile } from "node:fs/promises";
const payload:ClosePayload={schemaVersion:2,period:"2026-11",from:"2026-11-01",to:"2026-11-30",currency:"ARS",provisional:false,managementReport:{},sections:[
 {id:"sales",label:"Facturación",criterion:"Por emisión, neta de NC",warnings:[],evidence:[],metrics:[{key:"total",label:"Facturación fiscal neta",value:"12345678.90",unit:"money"}]},
 {id:"collections",label:"Cobros",criterion:"Fecha del cobro",warnings:[],evidence:[],metrics:[{key:"total",label:"Cobros",value:"11876543.21",unit:"money"}]},
 {id:"purchases",label:"Compras",criterion:"Por período asignado",warnings:[],evidence:[],metrics:[{key:"net",label:"Neto documental de compras",value:"4765432.10",unit:"money"}]},
 {id:"receivables",label:"Cuenta corriente",criterion:"Movimientos al corte",warnings:[],evidence:[],metrics:[{key:"debt",label:"Deuda al corte",value:"1234567.89",unit:"money"}]},
 ...["Recepción / Alojamiento","Restaurant","SPA","Eventos"].map((label,i)=>({id:"area-"+["lodging","restaurant","spa","events"][i],label,criterion:"Datos guardados del período. Las cantidades y los importes tienen su unidad y criterio explícitos.",warnings:["No sumar a facturación ni a Caja."],evidence:[],metrics:[...(i===0?[{key:"nights",label:"Noches ocupadas",value:"1248",unit:"count" as const},{key:"occupancy",label:"Ocupación",value:"78.4",unit:"percent" as const}]:[]),{key:"count",label:"Actividad realizada",value:"128",unit:"count" as const},{key:"amount",label:"Importe de referencia",value:"8765432.10",unit:"money" as const}],rankings:[{id:"ranking",label:"Lo más solicitado",quantityLabel:"Unidades",amountLabel:i===2?null:"Importe guardado",criterion:"Top 5 por cantidad e importe. El Excel conserva todas las filas.",rows:Array.from({length:35},(_,n)=>({id:String(n),label:(i===2?"Tratamiento incluido":"Servicio de ejemplo")+" "+n,quantity:String(35-n),amount:i===2?null:((n+1)*12345.67).toFixed(2)}))}]}))
]};
const version:FinancialCloseVersion={id:"00000000-0000-4000-8000-000000000001",period:"2026-11",version:3,fingerprint:"a".repeat(64),note:"Información ficticia para revisar el diseño.\n"+("Observación extensa de la revisión mensual. ".repeat(140)),reason:"Datos de ejemplo",createdBy:"Administración de ejemplo",createdAt:"2026-12-05T12:00:00Z",requestId:"00000000-0000-4000-8000-000000000002",payload};
it("genera un PDF paginado desde la versión recibida, sin consultar registros actuales",async()=>{
 const before=structuredClone(version);
 const bytes=await monthlyClosePdf(version);
 expect(bytes.subarray(0,5).toString()).toBe("%PDF-");
 const pages=(bytes.toString("latin1").match(/\/Type \/Page\b/g)??[]).length;
 expect(pages).toBeGreaterThan(4);expect(pages).toBeLessThan(30);
 expect(version).toEqual(before);
 if(process.env.MONTHLY_CLOSE_ARTIFACT_DIR){
  await mkdir(process.env.MONTHLY_CLOSE_ARTIFACT_DIR,{recursive:true});
  await writeFile(process.env.MONTHLY_CLOSE_ARTIFACT_DIR+"/cierre-ejemplo.pdf",bytes);
  await writeFile(process.env.MONTHLY_CLOSE_ARTIFACT_DIR+"/version-ejemplo.json",JSON.stringify(version,null,2));
 }
});
it("exporta una versión anterior sin agregar rankings con los datos actuales",async()=>{
 const legacy={...version,payload:{...payload,schemaVersion:1 as const,sections:payload.sections.slice(0,2)}};
 expect((await monthlyClosePdf(legacy)).subarray(0,5).toString()).toBe("%PDF-");
});
