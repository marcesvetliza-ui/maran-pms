import React, { useState } from "react";
import { Building2, Utensils, Sparkles, CalendarDays, FileText, ArrowDown, ArrowUp, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { monthlyCloseOverview, rankedCloseRows, type ClosePayload, type CloseSection, type CloseRanking, type CloseMetric } from "@shared/monthlyFinancialClose";
export const closeValue=(value:string|null,unit:string)=>value===null?"Sin importe":
 unit==="money"?new Intl.NumberFormat("es-AR",{style:"currency",currency:"ARS"}).format(Number(value)):
 unit==="percent"?Number(value).toLocaleString("es-AR")+"%":Number(value).toLocaleString("es-AR");
function Metrics({rows,hero=false}:{rows:CloseMetric[];hero?:boolean}){
 return <dl className={"grid min-w-0 gap-3 "+(hero?"sm:grid-cols-2 xl:grid-cols-3":"sm:grid-cols-2")}>{rows.map(m=>
  <div key={m.key} className={"min-w-0 rounded-xl border p-4 "+(hero?"border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-950":"border-transparent bg-slate-50 dark:bg-slate-900")}>
   <dt className="text-xs font-medium leading-5 text-muted-foreground">{m.label}</dt>
   <dd className={"mt-2 break-words font-semibold tracking-tight text-slate-900 dark:text-white "+(hero?"text-2xl":"text-xl")}>{closeValue(m.value,m.unit)}</dd>
  </div>
 )}</dl>;
}
export function CloseRankingCard({ranking:r}:{ranking:CloseRanking}){
 const [by,setBy]=useState<"quantity"|"amount">(r.id==="purchases"?"amount":"quantity"),[all,setAll]=useState(false),[page,setPage]=useState(1);
 const sorted=rankedCloseRows(r,by,all?r.rows.length:5),shown=all?sorted.slice((page-1)*25,page*25):sorted;
 return <section className="min-w-0 space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800" aria-label={r.label}>
  <div className="flex flex-wrap items-start justify-between gap-3">
   <div><h4 className="font-semibold">{r.label}</h4><p className="mt-1 text-xs text-muted-foreground">{all?"Todos los registros":"Top 5 del mes"}</p></div>
   {r.amountLabel&&<div role="group" aria-label={"Ordenar "+r.label} className="flex rounded-lg bg-muted p-1">
    {(["quantity","amount"] as const).map(k=><Button key={k} size="sm" variant={by===k?"secondary":"ghost"} aria-pressed={by===k} className="min-h-9 px-2 text-xs" onClick={()=>{setBy(k);setPage(1);}}>{k==="quantity"?"Cantidad":"Importe"}</Button>)}
   </div>}
  </div>
  <p className="text-xs leading-5 text-muted-foreground">{r.criterion}</p>
  {!shown.length?<p className="rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">Sin registros para este criterio.</p>:
   <ol className="divide-y divide-slate-100 dark:divide-slate-800">
    {shown.map((row,i)=><li key={row.id} className="flex min-w-0 gap-3 py-3">
     <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-xs font-semibold text-blue-700 dark:bg-blue-950 dark:text-blue-200">{(all?(page-1)*25:0)+i+1}</span>
     <div className="min-w-0 flex-1"><p className="break-words text-sm font-medium">{row.label}</p>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
       <span>{r.quantityLabel}: <strong className="font-medium text-foreground">{closeValue(row.quantity,"count")}</strong></span>
       {r.amountLabel&&<span>{r.amountLabel}: <strong className="font-medium text-foreground">{closeValue(row.amount,"money")}</strong></span>}
      </div>
     </div>
    </li>)}
   </ol>}
  {r.rows.length>5&&<div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
   <Button size="sm" variant="ghost" onClick={()=>{setAll(!all);setPage(1);}}>{all?"Volver al Top 5":"Ver todos ("+r.rows.length+")"}</Button>
   {all&&<div className="flex items-center gap-2 text-xs"><Button size="sm" variant="outline" disabled={page===1} onClick={()=>setPage(page-1)}>Anterior</Button><span>Página {page}</span><Button size="sm" variant="outline" disabled={page*25>=sorted.length} onClick={()=>setPage(page+1)}>Siguiente</Button></div>}
  </div>}
 </section>;
}
function Sector({section:s}:{section:CloseSection}){
 const Icon=({"area-lodging":Building2,"area-restaurant":Utensils,"area-spa":Sparkles,"area-events":CalendarDays} as Record<string,typeof Building2>)[s.id]??FileText;
 return <article className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-950">
  <div className="flex items-center gap-3 border-b border-slate-100 p-5 dark:border-slate-800">
   <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-200"><Icon aria-hidden="true" className="h-5 w-5"/></span>
   <div><p className="text-[10px] font-medium uppercase tracking-[0.16em] text-muted-foreground">Actividad del sector</p><h3 className="mt-1 text-lg font-semibold">{s.label}</h3></div>
  </div>
  <div className="min-w-0 space-y-5 p-4 sm:p-5">
   <p className="text-sm leading-6 text-muted-foreground">{s.criterion}</p>
   <Metrics rows={s.metrics}/>
   <div className="grid min-w-0 gap-4">{s.rankings?.map(r=><CloseRankingCard key={r.id} ranking={r}/>)}</div>
   {!!s.warnings.length&&<details className="rounded-xl bg-amber-50/70 p-3 text-amber-950 dark:bg-amber-950/20 dark:text-amber-200">
    <summary className="cursor-pointer text-xs font-medium">Criterios y observaciones · {s.warnings.length}</summary>
    <ul className="mt-2 list-disc space-y-2 pl-4 text-xs leading-5">{s.warnings.map(w=><li key={w}>{w}</li>)}</ul>
   </details>}
  </div>
 </article>;
}
export function MonthlyCloseReport({payload}:{payload:ClosePayload}){
 const areas=payload.sections.filter(s=>s.id.startsWith("area-")),expenses=payload.sections.filter(s=>s.id.startsWith("expense-"));
 return <div className="min-w-0 space-y-6">
  <section aria-label="Resumen general del mes" className="space-y-4">
   <div><p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-blue-700 dark:text-blue-300">Resumen general · ARS</p><h3 className="mt-1 text-xl font-semibold tracking-tight">El mes de un vistazo</h3></div>
   <Metrics rows={monthlyCloseOverview(payload)} hero/>
   <p className="flex items-start gap-2 rounded-xl bg-slate-50 p-3 text-xs leading-5 text-muted-foreground dark:bg-slate-900"><Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0"/>Facturación, producción y cobros tienen criterios diferentes y no se suman entre sí. Las compras documentales no representan pagos ni un costo completo.</p>
   {payload.comparison?<details className="rounded-xl border p-4"><summary className="cursor-pointer text-sm font-medium">Comparar con {payload.comparison.period} · versión {payload.comparison.version}</summary>
    <dl className="mt-3 grid gap-3 sm:grid-cols-2">{payload.comparison.metrics.map(m=>{const delta=Number(m.value)-Number(m.previous),Icon=delta>=0?ArrowUp:ArrowDown;return <div key={m.label} className="rounded-lg bg-muted/40 p-3"><dt className="text-xs text-muted-foreground">{m.label}</dt><dd className="mt-1 text-sm">{closeValue(m.previous,m.unit)} → {closeValue(m.value,m.unit)}<span className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><Icon aria-hidden="true" className="h-3 w-3"/>{m.unit==="percent"?Math.abs(delta).toLocaleString("es-AR")+" puntos":closeValue(String(Math.abs(delta)),m.unit)} {delta>=0?"más":"menos"}</span></dd></div>;})}</dl>
   </details>:<p className="text-xs text-muted-foreground">La comparación mensual aparecerá cuando haya dos meses finalizados con versiones y criterios comparables.</p>}
  </section>
  {!!areas.length&&<section aria-label="Detalle por área" className="space-y-4"><div><h3 className="text-xl font-semibold tracking-tight">Qué pasó en cada área</h3><p className="mt-1 text-sm text-muted-foreground">Actividad, lo más solicitado y compras asignadas. Cantidades e importes se pueden ordenar por separado.</p></div><div className="grid min-w-0 items-start gap-5 xl:grid-cols-2">{areas.map(s=><Sector key={s.id} section={s}/>)}</div></section>}
  {!!expenses.length&&<details className="rounded-2xl border p-4 sm:p-5"><summary className="cursor-pointer font-semibold">Compras de apoyo y gastos generales</summary><p className="my-3 text-sm text-muted-foreground">Cada documento se clasifica una sola vez por su cuenta. Los generales no se distribuyen entre áreas.</p><div className="grid min-w-0 items-start gap-4 xl:grid-cols-2">{expenses.map(s=><Sector key={s.id} section={s}/>)}</div></details>}
 </div>;
}
