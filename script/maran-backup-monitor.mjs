import { writeFile } from 'node:fs/promises';
import { checkRemoteCopies } from '../server/maran-offsite/monitor.mjs';
import { sendBackupNotice } from '../server/maran-offsite/notices.mjs';
import { expectedSlot } from '../server/maran-offsite/schedule-policy.mjs';

const env=process.env;
let result;
if(env.MARAN_BACKUP_MONITOR_ENABLED!=='true')result={kind:'maran-backup-monitor',state:'disabled',requests:0,writes:0};
else if(env.GITHUB_EVENT_NAME!=='schedule'||env.GITHUB_REF!=='refs/heads/main'||env.GITHUB_RUN_ATTEMPT!=='1'){
  result={kind:'maran-backup-monitor',state:'failed',error:'MONITOR_EXECUTION_REJECTED',requests:0,writes:0};
}else{
  result=await checkRemoteCopies(env);
  if(!result.healthy){
    const notice=await sendBackupNotice(env,{reason:result.reason||'MONITOR_FAILED',slot:result.slot||expectedSlot(new Date()),channel:'monitor'});
    result.noticeAccepted=notice.ok; if(!notice.ok)result.noticeError=notice.error;
  }
}
await writeFile('maran-backup-monitor-result.json',JSON.stringify(result,null,2)+'\n',{mode:0o600});
console.log(JSON.stringify(result,null,2));
if(result.state!=='disabled'&&!result.healthy)process.exitCode=1;
