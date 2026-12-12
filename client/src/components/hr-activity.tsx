import { useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, CalendarDays, Clock3 } from "lucide-react";
import { leaveRules, leaveTypes, sectors } from "@shared/hr";
import type { TrainingRow } from "@shared/hr-organization";
import { formatDisplayDate } from "@shared/date-display";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getArgentinaToday } from "@/lib/date-utils";

type Save = (action:{method:"POST"|"PUT"; path:string; body:unknown; after?:()=>void})=>void;
type Choice = { id:string; name:string };
type Person = { id:string; data:{firstName:string;lastName:string}; endedOn?:string|null };
const label = "grid min-w-0 gap-1 text-sm";
const select = "h-9 min-w-0 rounded-md border border-input bg-background px-2 text-sm";
const display = (value:string|null) => value ? formatDisplayDate(value) : "—";
const asText = (form:FormData,key:string) => String(form.get(key)??"").trim()||null;
const duration = (value:number|null) => value === null ? "Sin informar" : `${Math.floor(value/60)} h ${value%60} min`;
const signedDuration = (value:number|null) => value === null ? "Pendiente" : (value < 0 ? "−" : "+") + duration(Math.abs(value));

function lookup<T>(path:string) {
  return useQuery<T>({
    queryKey:["hr",path], queryFn:async ({signal})=>{
      const result=await fetch("/api/hr"+path,{signal,cache:"no-store"});
      if(!result.ok) throw Error(result.status===403?"Tu permiso o alcance no permite esta consulta.":"No se pudo cargar la información.");
      return result.json();
    }, retry:false,gcTime:0,
  });
}
function QueryState({query, empty}: {query:{isPending:boolean;error:Error|null;data?:unknown[]};empty:string}) {
  if(query.isPending) return <p role="status">Cargando…</p>;
  if(query.error) return <p role="alert" className="text-destructive">{query.error.message}</p>;
  return !query.data?.length ? <p className="text-muted-foreground text-sm">{empty}</p> : null;
}

function TrainingForm({ row, people, fixed, save, busy }:{
  row?:TrainingRow; people:Choice[]; fixed?:string; save:Save; busy:boolean;
}) {
  const requestId=useRef<string|null>(null);
  const handleSubmit=(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    if(busy) return;
    const element=event.currentTarget;
    const form=new FormData(element);
    const hours=asText(form,"hours"), minutes=asText(form,"minutes");
    const training={
      name:asText(form,"name"), startOn:asText(form,"startOn"), endOn:asText(form,"endOn"),
      durationMinutes:hours===null && minutes===null ? null : (Number(hours)||0)*60+(Number(minutes)||0),
      provider:asText(form,"provider"),participation:asText(form,"participation"),observations:asText(form,"observations"),
    };
    requestId.current ??= crypto.randomUUID();
    save(row ? {method:"PUT",path:"/training/"+row.id,body:{expectedVersion:row.version,training}}
      : {method:"POST",path:"/training",body:{requestId:requestId.current,employeeIds:fixed?[fixed]:form.getAll("employees"),training},
          after:()=>{ element.reset(); requestId.current=null; }});
  };
  return <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={handleSubmit}>
    {!row&&!fixed&&<label className={label+" sm:col-span-2"}>Participantes
      <select name="employees" multiple required size={Math.min(Math.max(people.length,2),5)} className={select+" h-auto py-2"}>
        {people.map(person=><option key={person.id} value={person.id}>{person.name}</option>)}
      </select><span className="text-xs text-muted-foreground">Podés seleccionar a más de una persona.</span>
    </label>}
    <label className={label}>Nombre o tema<Input required name="name" maxLength={180} defaultValue={row?.topic}/></label>
    <label className={label}>Institución o responsable<Input name="provider" maxLength={180} defaultValue={row?.provider??""}/></label>
    <label className={label}>Desde<Input required type="date" name="startOn" defaultValue={row?.startOn??getArgentinaToday()}/></label>
    <label className={label}>Hasta<Input type="date" name="endOn" defaultValue={row?.endOn??""}/></label>
    <div className="grid grid-cols-2 gap-2">
      <label className={label}>Horas<Input type="number" name="hours" min={0} max={1000} defaultValue={row?.durationMinutes!=null?Math.floor(row.durationMinutes/60):""}/></label>
      <label className={label}>Minutos<Input type="number" name="minutes" min={0} max={59} defaultValue={row?.durationMinutes!=null?row.durationMinutes%60:""}/></label>
    </div>
    <label className={label}>Participación<select name="participation" className={select} defaultValue={row?.participation==="Realizada"?"Realizada":"Pendiente"}>
      <option>Pendiente</option><option>Realizada</option>
    </select></label>
    <label className={label+" sm:col-span-2"}>Observaciones<textarea className="rounded-md border bg-background p-2" name="observations" maxLength={2000} defaultValue={row?.observations??""}/></label>
    <Button type="submit" className="justify-self-start" disabled={busy}>{row?"Guardar corrección":"Registrar capacitación"}</Button>
  </form>;
}

export function HrTraining({ people, employeeId, edit, busy, save, open, documents }:{
  people:Person[];employeeId?:string;edit:boolean;busy:boolean;save:Save;open:(id:string)=>void;documents?:()=>void;
}) {
  const [filters,setFilters]=useState({from:"",to:"",sector:""});
  const params=new URLSearchParams(Object.entries({...filters,employeeId:employeeId??""}).filter(([,value])=>value));
  const query=lookup<TrainingRow[]>("/training?"+params);
  const list=query.error?[]:query.data??[];
  const completed=list.filter(row=>row.participation==="Realizada");
  const choices=people.filter(row=>!row.endedOn).map(person=>({id:person.id,name:person.data.lastName+", "+person.data.firstName}));
  const totals = new Map<string,{name:string; sector:string; completed:number; known:number; minutes:number}>();
  for(const row of completed) {
    const total=totals.get(row.employeeId)??{name:row.name,sector:row.sector,completed:0,known:0,minutes:0};
    total.completed++;
    if(row.durationMinutes!==null){total.known++;total.minutes+=row.durationMinutes;}
    totals.set(row.employeeId,total);
  }
  const known=completed.filter(row=>row.durationMinutes!==null);
  const sectorTotals = new Map<string,{count:number;known:number;minutes:number}>();
  completed.forEach(row=>{
    const total=sectorTotals.get(row.sector)??{count:0,known:0,minutes:0};
    total.count++;
    if(row.durationMinutes!==null){total.known++;total.minutes+=row.durationMinutes;}
    sectorTotals.set(row.sector,total);
  });
  return <section className="grid gap-3 rounded-xl border bg-card p-4">
    <div className="flex items-center gap-2"><BookOpen size={19}/><h2 className="font-semibold">Capacitaciones</h2></div>
    <div className="flex flex-wrap gap-3">
      <label className={label}>Desde<Input type="date" value={filters.from} onChange={e=>setFilters({...filters,from:e.target.value})}/></label>
      <label className={label}>Hasta<Input type="date" value={filters.to} onChange={e=>setFilters({...filters,to:e.target.value})}/></label>
      {!employeeId&&<label className={label}>Sector<select className={select} value={filters.sector} onChange={e=>setFilters({...filters,sector:e.target.value})}>
        <option value="">Todos</option>{sectors.map(sector=><option key={sector}>{sector}</option>)}
      </select></label>}
    </div>
    {!query.isPending&&!query.error&&<p className="text-sm" role="status"><strong>{completed.length} realizadas</strong> · {known.length ? duration(known.reduce((sum,row)=>sum+(row.durationMinutes??0),0))+" registradas" : "Horas sin informar"}{completed.length>known.length ? ` · ${completed.length-known.length} realizadas sin duración` : ""}</p>}
    {edit&&<details className="rounded-md border p-3"><summary className="cursor-pointer font-medium">Nueva capacitación</summary>
      <TrainingForm people={choices} fixed={employeeId} save={save} busy={busy}/>
    </details>}
    {!employeeId&&sectorTotals.size>0&&<details className="rounded-md border p-3"><summary className="cursor-pointer font-medium">Totales por sector</summary>
      <ul className="mt-2 divide-y text-sm">{[...sectorTotals].map(([sector,total])=><li className="py-2" key={sector}>
        {sector} · {total.count} participaciones realizadas · {total.known?duration(total.minutes):"Horas sin informar"}
      </li>)}</ul>
    </details>}
    {!employeeId&&totals.size>0&&<details className="rounded-md border p-3"><summary className="cursor-pointer font-medium">Totales por persona</summary>
      <ul className="mt-2 divide-y text-sm">{[...totals].map(([id,total])=><li key={id} className="py-2">
        <button onClick={()=>open(id)} className="underline">{total.name}</button> · {total.sector} · {total.completed} realizadas · {total.known?duration(total.minutes):"Horas sin informar"}
      </li>)}</ul>
    </details>}
    <QueryState query={query} empty="No hay capacitaciones para este período y alcance."/>
    {!query.error&&list.map(row=><details key={row.id+":"+row.version} className="rounded-md border p-3">
      <summary className="cursor-pointer break-words font-medium">{row.topic} · {row.participation}</summary>
      <p className="mt-2 text-sm">{!employeeId&&<><button className="underline" onClick={()=>open(row.employeeId)}>{row.name}</button> · </>}
        {display(row.startOn)}{row.endOn?" al "+display(row.endOn):""} · {row.durationMinutes===null?"Horas sin informar":duration(row.durationMinutes)}{row.provider?" · "+row.provider:""}</p>
      {row.observations&&<p className="text-sm whitespace-pre-wrap break-words">{row.observations}</p>}
      {documents&&<Button size="sm" variant="ghost" onClick={documents}>Ver constancias en Documentación</Button>}
      {edit&&row.editable&&<details className="mt-3"><summary className="cursor-pointer text-sm">Corregir participación</summary><TrainingForm row={row} people={[]} save={save} busy={busy}/></details>}
    </details>)}
  </section>;
}

type Leave = {id:string; kind:string; state:string; approved:boolean; vacation:boolean; startOn:string; endOn:string; rule:string|null; days:number|null; returnOn:string|null; description:string|null};
export function HrLeaves({id,userId,edit,confidential,busy,save,showVacations,documents,notes}:{
  id:string;userId:string;edit:boolean;confidential:boolean;busy:boolean;save:Save;
  showVacations:()=>void; documents:()=>void; notes:()=>void;
}) {
  const query=lookup<Leave[]>("/employees/"+id+"/leaves");
  const [rule,setRule]=useState("Sin definir");
  const requestId=useRef<string|null>(null);
  return <section className="grid gap-3 rounded-xl border bg-card p-4">
    <div className="flex flex-wrap items-center gap-2"><CalendarDays size={19}/><h2 className="font-semibold">Licencias y ausencias</h2>
      <Button size="sm" variant="outline" className="sm:ml-auto" onClick={showVacations}>Gestionar vacaciones</Button></div>
    <p className="text-sm text-muted-foreground">Las vacaciones se gestionan con sus períodos y saldos. Para otras licencias, indicá cómo se cuentan los días.</p>
    {edit&&<details className="rounded-md border p-3"><summary className="cursor-pointer font-medium">Solicitar licencia</summary>
      <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={event=>{
        event.preventDefault(); if(busy)return;
        const element=event.currentTarget, form=new FormData(element);
        const description=asText(form,"description");
        requestId.current ??= crypto.randomUUID();
        save({method:"POST",path:"/employees/"+id+"/notes",body:{
          requestId:requestId.current,type:"Licencia",kind:"solicitud",startOn:asText(form,"startOn"),endOn:asText(form,"endOn"),
          description:description??"Solicitud de licencia",responsibleId:userId,confidential:form.has("confidential"),
          leave:{kind:asText(form,"kind"),rule,countedDates:(asText(form,"countedDates")??"").split(/[\s,]+/).filter(Boolean),returnOn:asText(form,"returnOn")},
        },after:()=>{element.reset();setRule("Sin definir");requestId.current=null;}});
      }}>
        <label className={label}>Tipo<select required name="kind" className={select}><option value="">Seleccioná</option>
          {leaveTypes.filter(kind=>confidential||kind!=="Médica").map(kind=><option key={kind}>{kind}</option>)}
        </select></label>
        <label className={label}>Cómputo<select className={select} value={rule} onChange={e=>setRule(e.target.value)}>
          {leaveRules.map(value=><option key={value}>{value}</option>)}</select>
          <span className="text-xs text-muted-foreground">Lunes a viernes incluye feriados. Usá Manual si corresponde excluir fechas concretas.</span>
        </label>
        <label className={label}>Desde<Input required type="date" name="startOn" defaultValue={getArgentinaToday()}/></label>
        <label className={label}>Hasta<Input required type="date" name="endOn"/></label>
        <label className={label}>Regreso previsto<Input type="date" name="returnOn"/></label>
        {rule==="Manual"&&<label className={label}>Fechas computadas<Input required name="countedDates" placeholder="AAAA-MM-DD, AAAA-MM-DD"/></label>}
        <label className={label+" sm:col-span-2"}>Observación administrativa<textarea name="description" className="rounded-md border bg-background p-2" maxLength={2000}/></label>
        {confidential&&<label className="flex items-center gap-2 text-sm"><input type="checkbox" name="confidential"/> Observación confidencial</label>}
        <Button type="submit" className="justify-self-start" disabled={busy}>Registrar solicitud</Button>
      </form>
    </details>}
    <QueryState query={query} empty="No hay licencias visibles en este legajo."/>
    {!query.error&&query.data?.map(leave=><div key={leave.id} className="rounded-md border p-3 text-sm">
      <p className="font-semibold">{leave.kind} · {leave.approved?"Aprobada":leave.state}</p>
      <p>{display(leave.startOn)} al {display(leave.endOn)} · {leave.days!==null?`${leave.days} días (${leave.rule})`:leave.vacation?"Ver cómputo en Vacaciones":leave.description!==null?"Cómputo sin definir":""}</p>
      {leave.returnOn&&<p>Regreso previsto {display(leave.returnOn)}</p>}
      {leave.description&&<p className="mt-1 break-words whitespace-pre-wrap">{leave.description}</p>}
      {leave.description!==null&&<div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={leave.vacation?showVacations:notes}>{leave.vacation?"Ver vacaciones":"Ver solicitud y decisiones"}</Button>
        <Button size="sm" variant="outline" onClick={documents}>Ver documentación</Button>
      </div>}
    </div>)}
  </section>;
}

type Review = {id:string;name:string;sector:string;plannedMinutes:number|null;recordedMinutes:number|null;difference:number|null;authorizedMinutes:number|null;hasGaps:boolean};
export function HrOvertime({open}:{open:(id:string)=>void}) {
  const [period,setPeriod]=useState(getArgentinaToday().slice(0,7));
  const [sector,setSector]=useState("");
  const [name,setName]=useState("");
  const query=lookup<Review[]>("/overtime-review?period="+encodeURIComponent(period));
  const result=query.error?[]:query.data?.filter(row=>(!sector||row.sector===sector)&&row.name.toLocaleLowerCase("es-AR").includes(name.trim().toLocaleLowerCase("es-AR")));
  return <section className="grid gap-3 rounded-xl border bg-card p-4">
    <div className="flex items-center gap-2"><Clock3 size={19}/><h2 className="font-semibold">Revisión de horas extras</h2></div>
    <p className="text-sm text-muted-foreground">Se muestran los días transcurridos del período. Las diferencias requieren revisión. Faltan reglas de autorización, pausas, feriados y redondeos del hotel. Los registros disponibles pueden provenir de importaciones o correcciones aprobadas; no acreditan que el fichador esté conectado.</p>
    <div className="flex flex-wrap gap-3">
      <label className={label}>Período<Input type="month" value={period} onChange={e=>e.target.value&&setPeriod(e.target.value)}/></label>
      <label className={label}>Persona<Input value={name} onChange={e=>setName(e.target.value)}/></label>
      <label className={label}>Sector<select className={select} value={sector} onChange={e=>setSector(e.target.value)}>
        <option value="">Todos</option>{sectors.map(value=><option key={value}>{value}</option>)}
      </select></label>
    </div>
    <QueryState query={query} empty="No hay personas para revisar en este período."/>
    {query.data?.length&&!result?.length?<p className="text-sm text-muted-foreground">No hay coincidencias para estos filtros.</p>:null}
    {result?.map(row=><div key={row.id} className="rounded-md border p-3">
      <button className="text-left font-semibold underline" onClick={()=>open(row.id)}>{row.name}</button><span className="ml-2 text-xs text-muted-foreground">{row.sector}</span>
      <dl className="mt-2 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        <div><dt>Previsto</dt><dd>{duration(row.plannedMinutes)}</dd></div>
        <div><dt>Registrado válido</dt><dd>{duration(row.recordedMinutes)}</dd></div>
        <div><dt>Diferencia a revisar</dt><dd>{signedDuration(row.difference)}</dd></div>
        <div><dt>Extras autorizadas</dt><dd>{row.authorizedMinutes===null?"Pendiente de configuración":duration(row.authorizedMinutes)}</dd></div>
      </dl>
      {row.hasGaps&&<p className="mt-2 text-xs text-muted-foreground">Pendiente de revisión de fichadas o correcciones.</p>}
    </div>)}
  </section>;
}
