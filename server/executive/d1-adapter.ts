import type pg from "pg";
import { addCalendarDays } from "@shared/nightAuditDate";
import { slotFor } from "./capture-clock";
import type { HotelInputsV1, Scope } from "./d1-contract";

// Only this bridge knows physical Xenia names. Projection is allowlisted in both directions.
type Field=[column:string,logical:string,type?:string];
type SetName=keyof HotelInputsV1["data"];
type SetSpec={table:string;fields:Field[];where?:string;extra?:string};
const definitions:Record<SetName,SetSpec>={
  units:{table:"rooms",fields:[["id","id"],["room_number","number"],["room_type_id","category"],
    ["is_active","active","boolean"],["is_virtual","virtual","boolean"]]},
  categories:{table:"room_types",fields:[["id","id"],["code","code"],["name","name"]]},
  closures:{table:"maintenance_blocks",fields:[["room_id","unit"],["block_from","from","date"],["block_to","to","date"]],
    where:"block_from<$2 AND block_to>$1"},
  stays:{table:"reservations",fields:[["id","id"],["room_id","unit"],["room_type_id","category"],
    ["check_in_date","arrival","date"],["check_out_date","departure","date"],["status","status"],["nights","nights","int"],
    ["total_room_amount","total","numeric"],["final_rate_per_night","finalRate","numeric"],
    ["pricing_scheme","pricing"],["pricing_revision","revision","int"],["special_rate_reason","hasSpecialReason","boolean"],
    ["nightly_pricing","prices","jsonb"],["room_history","assignments","jsonb"],["source","channel"],
    ["ota_channel_id","ota"],["rate_plan_id","plan"]],where:"check_in_date<$2 AND check_out_date>$1"},
  plans:{table:"rate_plans",fields:[["id","id"],["currency","currency"]],
    where:"id IN (SELECT rate_plan_id FROM reservations WHERE check_in_date<$2 AND check_out_date>$1)"},
  membership:{table:"group_reservation_links",fields:[["reservation_id","stay"],["group_id","group"]],
    where:"reservation_id IN (SELECT id FROM reservations WHERE check_in_date<$2 AND check_out_date>$1)"},
  allocations:{table:"group_room_blocks",fields:[["group_id","group"],["room_type_id","category"],["agreed_rate","rate","numeric"],
    ["quantity","quantity","int"],["block_check_in_date","from","date"],["block_check_out_date","to","date"]],
    where:"block_check_in_date<$2 AND block_check_out_date>$1"},
  charges:{table:"group_charges",fields:[["id","id"],["group_id","group"],["date","date","date"],["amount","amount","numeric"]],
    where:"date>=$1 AND date<$2",extra:",null::text description,null::text category,null::text billing_target,null::text reservation_id,null::text created_by,null::timestamp created_at"}
};
const keys=Object.keys(definitions) as SetName[];
export const projections=keys.map(key=>{
  const {table,fields}=definitions[key];
  return {table,columns:fields.map(([c])=>c).join(",")};
});

export async function extract(c:pg.PoolClient,scope:Scope,cut:string,observed:string,afterUnits:()=>Promise<void>):Promise<HotelInputsV1>{
  const endExclusive=addCalendarDays(cut,400);
  const zone="America/Argentina/Buenos_Aires";
  const scheduled=slotFor({zone,start:cut,time:"04:30",windowMinutes:90},cut,new Date(observed)).scheduled!;
  const data={} as HotelInputsV1["data"];
  for(const key of keys){
    const {table,fields,where}=definitions[key];
    const cols=fields.map(([col,name,type])=>{
      let expr=type==="date"?col+"::text":col;
      if(name==="hasSpecialReason") expr="coalesce(length(btrim(special_rate_reason,E' \\t\\r\\n'))>0,false)";
      return expr+' AS "'+name+'"';
    });
    const rows=(await c.query("SELECT "+cols.join(",")+" FROM public."+table+(where?" WHERE "+where:""),where?[cut,endExclusive]:[])).rows;
    if(key==="stays") for(const r of rows) {
      if(r.prices!=null) r.prices=r.prices.map(({date,rateCents,discountCents}:any)=>({date,rateCents,discountCents}));
      if(r.assignments!=null) r.assignments=r.assignments.map(({roomId,roomTypeId,from,to}:any)=>({roomId,roomTypeId,from,to}));
    }
    Object.assign(data,{[key]:rows});
    if(key==="units") await afterUnits();
  }
  return {scope,cut,endExclusive,zone,observed,scheduled,currencyFallback:"ARS",synthetic:true,
    contract:"hotel-input/1",origin:"observed",data};
}

// Transaction-local compatibility projection for the unchanged engine. No source access.
export async function hydrate(c:pg.PoolClient,input:HotelInputsV1){
  if(input.contract!=="hotel-input/1" || !input.synthetic || input.endExclusive!==addCalendarDays(input.cut,400))
    throw Error("contract");
  await c.query("SET LOCAL search_path=pg_temp,pg_catalog");
  for(const key of keys){
    const {table,fields,extra}=definitions[key];
    const cols=fields.map(([col,name])=> (name==="hasSpecialReason"?
      "CASE WHEN \"hasSpecialReason\" THEN 'present' END":'"'+name+'"')+' AS '+col);
    const schema=fields.map(([,name,type])=>'"'+name+'" '+(type??"text"));
    await c.query("CREATE TEMP TABLE "+table+" ON COMMIT DROP AS SELECT "+cols.join(",")+(extra??"")+
      " FROM jsonb_to_recordset($1::jsonb) AS src("+schema.join(",")+")",[JSON.stringify(input.data[key])]);
  }
}
