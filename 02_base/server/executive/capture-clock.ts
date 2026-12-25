import { addCalendarDays } from "@shared/nightAuditDate";

export type Schedule = { zone:string; time:string; windowMinutes:number; start:string };
export type Slot = { cut:string; scheduled:string|null; state:"early"|"due"|"gap" };
export function civil(zone:string, instant:Date) {
  return new Intl.DateTimeFormat("en-CA",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit"}).format(instant);
}

// Earliest occurrence for a repeated minute. A skipped minute is an explicit gap.
export function slotFor(plan:Schedule, cut:string, now:Date):Slot {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(plan.time) || !Number.isInteger(plan.windowMinutes) ||
      plan.windowMinutes<1 || plan.windowMinutes>1440) throw Error("schedule");
  const local=new Intl.DateTimeFormat("sv-SE",{timeZone:plan.zone,year:"numeric",month:"2-digit",
    day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
  const target=cut+" "+plan.time;
  const nominal=Date.parse(cut+"T"+plan.time+":00Z");
  if(!Number.isFinite(nominal)) throw Error("cut");
  let due=Infinity;
  for (const offset of [-24,0,24]) {
    const probe=nominal+offset*3600000;
    const candidate=nominal+probe-Date.parse(local.format(probe).replace(" ","T")+":00Z");
    if (local.format(candidate)===target) due=Math.min(due,candidate);
  }
  if (!Number.isFinite(due)) return {cut,scheduled:null,state:local.format(now)<target?"early":"gap"};
  const age=now.getTime()-due;
  const state=age<0?"early":(civil(plan.zone,now)!==cut || age>=plan.windowMinutes*60000)?"gap":"due";
  return {cut,scheduled:new Date(due).toISOString(),state};
}

export function slots(plan:Schedule,now:Date) {
  const today=civil(plan.zone,now);
  if (!/^\d{4}-\d\d-\d\d$/.test(plan.start) || addCalendarDays(plan.start,0)!==plan.start) throw Error("start");
  const result:Slot[]=[];
  // Bound gap discovery, not the lifetime of the schedule.
  const oldest=addCalendarDays(today,-400);
  for(let cut=plan.start<oldest?oldest:plan.start;cut<=today;cut=addCalendarDays(cut,1)) result.push(slotFor(plan,cut,now));
  return result;
}
