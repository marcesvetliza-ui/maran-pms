import { cleanup,fireEvent,render,screen,within } from "@testing-library/react";
import { afterEach,it,expect } from "vitest";
import { CloseRankingCard,MonthlyCloseReport } from "./monthly-close-report";
import { compareFinancialClose,rankedCloseRows,type ClosePayload,type CloseRanking } from "@shared/monthlyFinancialClose";
afterEach(cleanup);
const ranking:CloseRanking={id:"dishes",label:"Platos y bebidas",quantityLabel:"Unidades",amountLabel:"Subtotal guardado",criterion:"Líneas guardadas, sin cancelaciones.",rows:[
 {id:"a",label:"Café",quantity:"100",amount:"1000.00"},{id:"b",label:"Cena especial",quantity:"2",amount:"5000.00"},
 ...Array.from({length:30},(_,i)=>({id:"x"+i,label:"Plato "+i,quantity:"1",amount:"10.00"}))
]};
it("ordena cantidad e importe sobre todo el universo y permite consultar todos los registros",()=>{
 render(<CloseRankingCard ranking={ranking}/>);
 expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("Café");
 fireEvent.click(screen.getByRole("button",{name:"Importe"}));
 expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("Cena especial");
 expect(screen.getAllByRole("listitem")).toHaveLength(5);
 fireEvent.click(screen.getByRole("button",{name:"Ver todos (32)"}));
 expect(screen.getAllByRole("listitem")).toHaveLength(25);
 fireEvent.click(screen.getByRole("button",{name:"Siguiente"}));
 expect(screen.getAllByRole("listitem")).toHaveLength(7);
 expect(ranking.rows[0].id).toBe("a");
});
it("no presenta precios de catálogo ni un botón de importes para tratamientos sin valor independiente",()=>{
 render(<CloseRankingCard ranking={{...ranking,label:"Tratamientos realizados",amountLabel:null,rows:[{id:"t",label:"Masaje incluido",quantity:"3",amount:null}]}}/>);
 expect(screen.queryByRole("button",{name:"Importe"})).not.toBeInTheDocument();
 expect(screen.getByText("Masaje incluido")).toBeInTheDocument();
});
it("conserva las versiones anteriores sin inventar rankings ni ocupación",()=>{
 const payload:ClosePayload={schemaVersion:1,period:"2026-11",from:"2026-11-01",to:"2026-11-30",currency:"ARS",provisional:false,managementReport:{},sections:[]};
 render(<MonthlyCloseReport payload={payload}/>);
 expect(screen.getByRole("heading",{name:"El mes de un vistazo"})).toBeInTheDocument();
 expect(screen.queryByRole("heading",{name:"Qué pasó en cada área"})).not.toBeInTheDocument();
});
it("detecta cambios de composición aun cuando se compense el total y usa un desempate estable",()=>{
 const payload:ClosePayload={schemaVersion:2,period:"2026-11",from:"2026-11-01",to:"2026-11-30",currency:"ARS",provisional:false,managementReport:{},sections:[{id:"area-restaurant",label:"Restaurant",criterion:"Guardado",metrics:[],evidence:[],warnings:[],rankings:[ranking]}]};
 const next=structuredClone(payload);next.sections[0].rankings![0].rows[0].quantity="99";
 expect(compareFinancialClose(payload,next)[0].rankingsChanged).toBe(true);
 expect(rankedCloseRows(ranking,"amount")[0].label).toBe("Cena especial");
 expect(rankedCloseRows({...ranking,rows:ranking.rows.slice().reverse()},"quantity")).toEqual(rankedCloseRows(ranking,"quantity"));
});
