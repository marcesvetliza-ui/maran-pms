import { useMemo, useRef, useState } from "react";
import { ArrowUpRight, ChevronDown, ChevronRight, GitFork, List, Minus, Plus, Search, UsersRound } from "lucide-react";
import type { OrgPerson } from "@shared/hr-organization";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import "./hr-organigram.css";

type Node = OrgPerson & { children: Node[] };
const normalized = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("es-AR");

function forest(people: OrgPerson[]) {
  const nodes = new Map(people.map(person => [person.id, { ...person, children: [] } as Node]));
  const roots: Node[] = [];
  for (const node of nodes.values()) {
    const superior = node.supervisorId ? nodes.get(node.supervisorId) : undefined;
    if (superior) superior.children.push(node);
    else roots.push(node);
  }
  return { branches: roots.filter(root => root.children.length), unassigned: roots.filter(root => !root.children.length) };
}

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0,2).map(part => part[0]).join("");
}

export function HrOrganigram({ people, open, editable, busy, save, filters, setFilters }: {
  filters:{query:string;sector:string}; setFilters:(filters:{query:string;sector:string})=>void;
  people: OrgPerson[]; open:(id:string)=>void; editable:boolean; busy:boolean;
  save:(person:OrgPerson, supervisorId:string|null, effectiveOn:string)=>void;
}) {
  const [mode, setMode] = useState<"chart"|"list">("chart");
  const { query, sector } = filters;
  const [zoom, setZoom] = useState(100);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState<string|null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const inspector = useRef<HTMLDivElement>(null);
  const choose = (id:string) => {
    setFocus(id);
    requestAnimationFrame(()=>inspector.current?.scrollIntoView({block:"nearest",behavior:"smooth"}));
  };
  const byId = useMemo(() => new Map(people.map(person => [person.id,person])),[people]);
  const sectors = [...new Set(people.map(person=>person.sector))].sort();
  const matching = people.filter(person => (!sector || person.sector === sector) &&
    normalized([person.name,person.position,person.fileNumber].join(" ")).includes(normalized(query.trim())));
  const matchIds = new Set(matching.map(person=>person.id));
  for (const person of matching) {
    let parent = person.supervisorId;
    while (parent && !matchIds.has(parent)) {
      matchIds.add(parent);
      parent = byId.get(parent)?.supervisorId ?? null;
    }
  }
  const tree = forest(people.filter(person=>matchIds.has(person.id)));
  const selected = focus ? byId.get(focus) : undefined;
  const candidateSupervisors = selected ? people.filter(person => {
    let pointer: OrgPerson | undefined = person;
    while (pointer) {
      if (pointer.id === selected.id) return false;
      pointer = pointer.supervisorId ? byId.get(pointer.supervisorId) : undefined;
    }
    return true;
  }) : [];
  const filtered = !!(query.trim() || sector);
  const grouped = sectors.map(name=>[name,matching.filter(person=>person.sector===name)] as const).filter(([,items])=>items.length);
  const toggle = (id:string) => setCollapsed(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  function tile(person:Node) {
    const closed = collapsed.has(person.id) && !filtered;
    return <li key={person.id} className="hr-org-node">
      <div className={`hr-org-card ${focus===person.id ? "hr-org-selected" : ""}`}>
        <button type="button" className="hr-org-person" onClick={()=>choose(person.id)} aria-pressed={focus===person.id}>
          <span className="hr-org-avatar" aria-hidden>{initials(person.name)}</span>
          <span className="min-w-0 grow">
            <span className="block break-words font-semibold">{person.name}</span>
            <span className="block break-words text-xs text-muted-foreground">{person.position || "Puesto sin informar"}</span>
          </span>
        </button>
        <div className="hr-org-card-foot">
          <span>{person.sector}</span>
          {!!person.children.length && <button className="hr-org-expand" aria-expanded={!closed} disabled={filtered}
            aria-label={`${closed?"Expandir":"Contraer"} equipo de ${person.name}`} onClick={()=>toggle(person.id)}>
            {person.children.length} {closed ? <ChevronRight size={14}/> : <ChevronDown size={14}/>}
          </button>}
        </div>
        {!person.supervisorId && <p className="hr-org-root-note">Sin responsable asignado</p>}
      </div>
      {!closed && !!person.children.length && <ul className="hr-org-children">{person.children.map(tile)}</ul>}
    </li>;
  }

  const list = (items:OrgPerson[]) => <ul className="divide-y">{items.map(person=><li key={person.id} className="flex items-center justify-between gap-3 py-3">
    <div className="min-w-0">
      <button className="text-left font-semibold hover:underline break-words" onClick={()=>choose(person.id)}>{person.name}</button>
      <p className="text-xs text-muted-foreground break-words">{person.position || "Puesto sin informar"} · {person.supervisorId ? `Depende de ${byId.get(person.supervisorId)?.name}` : "Sin responsable asignado"}</p>
    </div>
    <Button variant="ghost" size="icon" aria-label={`Abrir legajo de ${person.name}`} onClick={()=>open(person.id)}><ArrowUpRight size={17}/></Button>
  </li>)}</ul>;

  return <section className="hr-org">
    <header className="hr-org-header">
      <div className="hr-org-title-icon"><GitFork aria-hidden size={23}/></div>
      <div><h2 className="text-2xl font-semibold tracking-tight">Organigrama</h2>
        <p className="text-sm text-muted-foreground">Consultá los equipos y las dependencias del hotel.</p></div>
      <div className="hr-org-switch" aria-label="Vista del organigrama">
        <button className={mode==="chart"?"active":""} aria-pressed={mode==="chart"} onClick={()=>setMode("chart")}><GitFork size={15}/> Diagrama</button>
        <button className={mode==="list"?"active":""} aria-pressed={mode==="list"} onClick={()=>setMode("list")}><List size={16}/> Por sector</button>
      </div>
    </header>
    <div className="hr-org-toolbar">
      <label className="hr-org-search"><Search size={16} aria-hidden/><Input aria-label="Buscar en el organigrama" value={query}
        placeholder="Buscar por nombre, puesto o legajo" onChange={event=>setFilters({...filters,query:event.target.value})}/></label>
      <select aria-label="Sector del organigrama" value={sector} onChange={event=>setFilters({...filters,sector:event.target.value})}>
        <option value="">Todos los sectores</option>{sectors.map(name=><option key={name}>{name}</option>)}
      </select>
      <span role="status" className="hr-org-count"><UsersRound size={15}/> {matching.length} {matching.length===1?"persona":"personas"}</span>
    </div>
    {selected && <div ref={inspector} className="hr-org-inspector">
      <div className="min-w-0"><p className="font-semibold break-words">{selected.name}</p>
        <p className="text-xs text-muted-foreground">Legajo {selected.fileNumber} · {selected.sector}</p></div>
      <Button size="sm" variant="outline" onClick={()=>open(selected.id)}>Ver legajo <ArrowUpRight size={15}/></Button>
      {editable && <details key={selected.id+":"+selected.version} className="w-full"><summary className="cursor-pointer text-sm font-medium">Editar dependencia</summary>
        <form className="mt-2 grid gap-2 sm:grid-cols-[1fr,auto,auto] sm:items-end" onSubmit={event=>{
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          save(selected,String(fields.get("superior")||"")||null,String(fields.get("effectiveOn")));
        }}>
          <label className="grid gap-1 text-sm">Superior directo<select name="superior" defaultValue={selected.supervisorId??""}>
            <option value="">Sin responsable asignado</option>
            {candidateSupervisors.map(person=><option key={person.id} value={person.id}>{person.name} · {person.sector}</option>)}
          </select></label>
          <label className="grid gap-1 text-sm">Vigencia<Input required name="effectiveOn" type="date" defaultValue={new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Argentina/Buenos_Aires"}).format(new Date())}/></label>
          <Button type="submit" disabled={busy}>Guardar dependencia</Button>
        </form>
      </details>}
      <button className="hr-org-dismiss text-sm underline" onClick={()=>setFocus(null)}>Cerrar selección</button>
    </div>}
    {!matching.length && <p className="p-6 text-sm text-muted-foreground">No hay personas para estos filtros o tu alcance.</p>}
    {!!matching.length && mode==="chart" && <div className="hr-org-diagram">
      {!!tree.branches.length && <>
        <div className="hr-org-canvas-bar">
          <span>Dependencias directas</span>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon" aria-label="Alejar" onClick={()=>setZoom(value=>Math.max(65,value-10))} disabled={zoom<=65}><Minus size={16}/></Button>
            <Button variant="ghost" size="sm" aria-label="Restablecer zoom" onClick={()=>{setZoom(100);stage.current?.scrollTo(0,0);}}>{zoom}%</Button>
            <Button variant="ghost" size="icon" aria-label="Acercar" onClick={()=>setZoom(value=>Math.min(130,value+10))} disabled={zoom>=130}><Plus size={16}/></Button>
          </div>
        </div>
        <div ref={stage} className="hr-org-canvas" tabIndex={0} aria-label="Diagrama desplazable del organigrama">
          <ul className="hr-org-roots" style={{zoom:zoom/100}}>{tree.branches.map(tile)}</ul>
        </div>
      </>}
      {!!tree.unassigned.length && <details open={!tree.branches.length} className="hr-org-unassigned"><summary>Sin responsable asignado · {tree.unassigned.length}</summary>{list(tree.unassigned)}</details>}
    </div>}
    {!!matching.length && <div className={mode==="list"?"hr-org-sector-list":"hr-org-sector-list hr-org-mobile-list"}>
      {grouped.map(([name,items])=><details key={name} open={filtered || grouped.length===1} className="hr-org-unassigned">
        <summary>{name} · {items.length}</summary>{list(items)}
      </details>)}
    </div>}
  </section>;
}
