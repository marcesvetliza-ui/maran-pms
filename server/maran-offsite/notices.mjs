import { alertConfig } from './schedule-policy.mjs';
import { hash } from './policy.mjs';

const REASONS = {
  BACKUP_FAILED:'La copia programada no pudo completarse. Revisá el último intento antes de iniciar otra.',
  STORAGE_LIMIT:'El almacenamiento alcanzó el umbral o no tiene margen para otra copia. Las copias existentes se conservan.',
  SCHEDULE_MISSING:'No se encontró una copia automática válida para la última ventana programada.',
  BACKUP_STALE:'El punto de captura de la última copia superó el límite previsto.',
  MONITOR_FAILED:'El control externo no pudo comprobar una copia válida. Requiere revisión.',
};
export async function sendBackupNotice(env,event,fetchImpl=fetch) {
  let config;try{config=alertConfig(env);}catch{return {ok:false,error:'BACKUP_ALERT_NOT_CONFIGURED'};}
  if(!Object.hasOwn(REASONS,event.reason)||!/^\d{4}-\d{2}-\d{2}@(03|15)$/.test(event.slot||'')||!['origin','monitor'].includes(event.channel))return {ok:false,error:'BACKUP_ALERT_EVENT_REJECTED'};
  const body={from:config.from,to:[config.to],subject:`[Maran] Revisar respaldos — ${event.slot}`,
    text:`${REASONS[event.reason]}\n\nSistema: Maran PMS.\nVentana: ${event.slot.replace('@',' ')} (Argentina).\nControl: ${event.channel==='origin'?'ejecución de la copia':'verificación externa'}.\n\nAbrí https://maranpms.com.ar/email-config con tu administrador.\nEl aviso no contiene adjuntos, datos del hotel ni claves. No indica que la restauración funcional haya sido comprobada.`};
  try {
    const response=await fetchImpl('https://api.resend.com/emails',{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{Authorization:`Bearer ${config.key}`,'Content-Type':'application/json','Idempotency-Key':'maran-backup-'+hash(event.channel+':'+event.slot)},body:JSON.stringify(body)});
    // Never print or persist arbitrary provider errors, addresses or message bodies.
    await response.body?.cancel();return response.ok?{ok:true}:{ok:false,error:'BACKUP_ALERT_PROVIDER_REJECTED'};
  }catch{return {ok:false,error:'BACKUP_ALERT_NETWORK_FAILED'};}
}
