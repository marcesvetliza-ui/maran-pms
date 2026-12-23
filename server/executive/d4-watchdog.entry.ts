import {supervise,projectClient,type Receipt} from './d4-watchdog';

// Forked by the PMS lab container, never by the Executive capture worker.
// No source/historical URLs or existing account credentials enter this process.
if(process.env.NODE_ENV==='test' && process.send) {
  process.once('message',async(message:{receipt:Receipt;token:string;kind:'project'|'workspace'})=>{
    const query=projectClient(message.token,fetch,message.kind);
    const report=(event:Record<string,unknown>)=>console.log('D4-SUPERVISOR '+JSON.stringify(event));
    try {
      await supervise(message.receipt,{now:Date.now,wait:ms=>new Promise(resolve=>setTimeout(resolve,ms)),query,report});
    } catch {report({event:'supervisor_failed',manualCleanupRequired:true});process.exitCode=1;}
    finally {if(process.connected)process.disconnect();}
  });
}
