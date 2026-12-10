import { TARGET, LIMITS, safeError } from './policy.mjs';
import { SCHEDULE, AUTOMATIC_LIMITS, scheduleConfig, currentSlot } from './schedule-policy.mjs';
import { claimScheduledSlot } from './state.mjs';
import { capture } from './runner.mjs';
import { sendBackupNotice } from './notices.mjs';

export function scheduledController(env,dependencies={}) {
  const seen=new Set();let active=false;
  return async function tick(now=new Date()) {
    if(active)return {state:'busy'};
    if(!scheduleConfig(env).enabled)return {state:'disabled'};
    const slot=currentSlot(now);if(!slot||seen.has(slot))return {state:'idle'};
    seen.add(slot);if(seen.size>30)seen.delete(seen.values().next().value);active=true;
    let claimed=false,noticeStarted=false;
    try {
      claimed=await claimScheduledSlot(slot,dependencies.root||TARGET.files);
      if(!claimed)return {state:'slot_already_claimed'};
      const result=await (dependencies.capture||capture)(env,dependencies.captureDependencies,slot);
      const success=result.state==='stored_verified';
      let notice;
      if(!success){noticeStarted=true;notice=await (dependencies.notice||sendBackupNotice)(env,{slot,channel:'origin',reason:
        ['BUCKET_CAPACITY_INSUFFICIENT','BUCKET_LIMIT_EXCEEDED'].includes(result.error)?'STORAGE_LIMIT':'BACKUP_FAILED'});}
      return {state:success?'stored_verified':'failed',automatic:true,slot,notice:notice?.ok===true,
        ...(success?{}:{error:'SCHEDULED_COPY_NOT_VERIFIED'})};
    }catch(error){
      // On claim failure no capture is attempted. The external monitor remains
      // responsible for missing slots; do not create an unbounded mail loop.
      if(claimed&&!noticeStarted)await (dependencies.notice||sendBackupNotice)(env,{slot,channel:'origin',reason:'BACKUP_FAILED'}).catch(()=>{});
      return {state:'failed',error:claimed?'SCHEDULED_COPY_FAILED':'SCHEDULE_CLAIM_FAILED'};
    }finally{active=false;}
  };
}
export function startMaranBackupScheduler(env,log=()=>{}) {
  let config;try{config=scheduleConfig(env);}catch(error){log({kind:'maran-backup-schedule',state:'disabled',error:safeError(error)});return ()=>{};}
  if(!config.enabled)return ()=>{};
  log({kind:'maran-backup-schedule',state:'enabled',hours:SCHEDULE.hours,zone:SCHEDULE.zone,
    windowMinutes:SCHEDULE.windowMs/60000,totalLimitBytes:AUTOMATIC_LIMITS.total,bucketLimitBytes:LIMITS.bucket});
  const tick=scheduledController(env);
  const run=()=>{void tick().then(result=>{if(!['idle','slot_already_claimed','busy'].includes(result.state))log({kind:'maran-backup-schedule',...result});}).catch(()=>log({kind:'maran-backup-schedule',state:'failed',error:'SCHEDULER_CHECK_FAILED'}));};
  const timer=setInterval(run,SCHEDULE.tickMs);timer.unref();run();
  return ()=>clearInterval(timer);
}
