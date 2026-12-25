import type pg from "pg";
import { addCalendarDays } from "@shared/nightAuditDate";
import { slotFor } from "./capture-clock";
import type { HotelInputs, HotelInputsV2, Scope } from "./d1-contract";

// Only this bridge knows physical Xenia names. Projection is allowlisted in both directions.
type Field=[column:string,logical:string,type?:string];
type SetName=keyof HotelInputsV2["data"];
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

// ECMAScript WhiteSpace + LineTerminator, checked against trim() in the lab.
// Pass as a parameter so the original reason never leaves PostgreSQL.
const trimChars="\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";
const civil=(value:unknown)=>typeof value==="string" && /^\d{4}-\d\d-\d\d$/.test(value);

// Never filter individual bad lines. That could turn an invalid contract into a valid one.
// Calendar, totals and discount semantics remain the engine's responsibility.
export function projectDetails(prices:unknown,assignments:unknown){
  const invalidPriceShape=prices!=null && (!Array.isArray(prices) || !prices.every(n=>
    civil(n?.date) && Number.isSafeInteger(n.rateCents) && Number.isSafeInteger(n.discountCents)));
  const invalidAssignmentShape=assignments!=null && (!Array.isArray(assignments) || !assignments.every(a=>
    typeof a?.roomId==="string" && typeof a.roomTypeId==="string" && civil(a.from) && civil(a.to)));
  return {
    invalidPriceShape, invalidAssignmentShape,
    prices:!invalidPriceShape && Array.isArray(prices)
      ? prices.map(({date,rateCents,discountCents})=>({date,rateCents,discountCents})) : null,
    assignments:!invalidAssignmentShape && Array.isArray(assignments)
      ? assignments.map(({roomId,roomTypeId,from,to})=>({roomId,roomTypeId,from,to})) : null
  };
}

export async function extract(c:pg.PoolClient,scope:Scope,cut:string,observed:string,afterUnits:()=>Promise<void>):Promise<HotelInputsV2>{
  const endExclusive=addCalendarDays(cut,400);
  const zone="America/Argentina/Buenos_Aires";
  const scheduled=slotFor({zone,start:cut,time:"04:30",windowMinutes:90},cut,new Date(observed)).scheduled!;
  const data={} as HotelInputsV2["data"];
  for(const key of keys){
    const {table,fields,where}=definitions[key];
    const cols=fields.map(([col,name,type])=>{
      let expr=type==="date"?col+"::text":col;
      if(name==="hasSpecialReason") expr="coalesce(length(btrim(special_rate_reason,$3))>0,false)";
      return expr+' AS "'+name+'"';
    });
    const params=where?[cut,endExclusive]:[];
    if(key==="stays") params.push(trimChars);
    const rows=(await c.query("SELECT "+cols.join(",")+" FROM public."+table+(where?" WHERE "+where:""),params)).rows;
    if(key==="stays") for(const r of rows) Object.assign(r,projectDetails(r.prices,r.assignments));
    Object.assign(data,{[key]:rows});
    if(key==="units") await afterUnits();
  }
  return {scope,cut,endExclusive,zone,observed,scheduled,currencyFallback:"ARS",synthetic:true,
    contract:"hotel-input/2",origin:"observed",data};
}

// Transaction-local compatibility projection for the unchanged engine. No source access.
export async function hydrate(c:pg.PoolClient,input:HotelInputs){
  if(!["hotel-input/1","hotel-input/2"].includes(input.contract) || !input.synthetic || input.endExclusive!==addCalendarDays(input.cut,400))
    throw Error("contract");
  if(input.contract==="hotel-input/2") for(const stay of input.data.stays){
    if(stay.invalidAssignmentShape!==false) throw Error("invalid assignments");
    if(typeof stay.invalidPriceShape!=="boolean" || (stay.invalidPriceShape && stay.prices!==null)) throw Error("invalid price marker");
  }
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
