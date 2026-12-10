import { TARGET, LIMITS, fail, dayInArgentina } from './policy.mjs';

export const SCHEDULE = Object.freeze({ zone:'America/Argentina/Cordoba', hours:Object.freeze([3,15]), windowMs:3600000,
  tickMs:60000, monitorCron:'20 7,19 * * *', monitorAgeMs:13*3600000, monitorDurationMs:120000,
  monitorRequests:21, bucketWarning:4*1024**3 });
// Tighter limits for unattended copies; the reviewed manual limits stay intact.
export const AUTOMATIC_LIMITS = Object.freeze({ ...LIMITS, database:48*1024**2, files:16*1024**2,
  capsule:2*1024**2,total:64*1024**2,requests:16,sourceDatabase:256*1024**2,sourceFiles:32*1024**2 });
const address = value => typeof value==='string' && value.length<=254 && /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,63}$/.test(value);
export function alertConfig(env) {
  if(env.MARAN_BACKUP_ALERT_ENABLED!=='true') fail('BACKUP_ALERT_DISABLED');
  if(!address(env.MARAN_BACKUP_ALERT_TO)||!address(env.MARAN_BACKUP_ALERT_FROM)) fail('BACKUP_ALERT_ADDRESS_INVALID');
  if(!/^re_[A-Za-z0-9_-]{16,250}$/.test(env.MARAN_BACKUP_ALERT_RESEND_API_KEY||'')) fail('BACKUP_ALERT_CREDENTIAL_MISSING');
  return {to:env.MARAN_BACKUP_ALERT_TO,from:env.MARAN_BACKUP_ALERT_FROM,key:env.MARAN_BACKUP_ALERT_RESEND_API_KEY};
}
export function scheduleConfig(env) {
  if(env.MARAN_OFFSITE_AUTOMATIC_ENABLED!=='true')return {enabled:false};
  if(env.RAILWAY_PROJECT_ID!==TARGET.project||env.RAILWAY_ENVIRONMENT_ID!==TARGET.environment||env.RAILWAY_SERVICE_ID!==TARGET.service)fail('SOURCE_INSTALLATION_REJECTED');
  if(env.MARAN_OFFSITE_BACKUP_ENABLED!=='true'||env.HR_BACKUP_DIRECTORY!==TARGET.files||env.HR_BACKUP_STORAGE_DURABLE!=='true')fail('AUTOMATIC_SOURCE_NOT_READY');
  alertConfig(env);return {enabled:true};
}
const parts = date => Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:SCHEDULE.zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}).formatToParts(date).map(p=>[p.type,p.value]));
export function slotStart(slot) {
  if(!/^\d{4}-\d{2}-\d{2}@(03|15)$/.test(slot||''))fail('SCHEDULE_SLOT_INVALID');
  const [day,hour]=slot.split('@'),[y,m,d]=day.split('-').map(Number);
  const date=new Date(Date.UTC(y,m-1,d,Number(hour)+3));
  if(dayInArgentina(date)!==day||parts(date).hour!==hour)fail('SCHEDULE_TIMEZONE_REJECTED');
  return date;
}
export function currentSlot(date) {
  const p=parts(date),hour=Number(p.hour);if(!SCHEDULE.hours.includes(hour))return null;
  const slot=`${p.year}-${p.month}-${p.day}@${p.hour}`,age=date-slotStart(slot);
  return age>=0&&age<SCHEDULE.windowMs?slot:null;
}
export function expectedSlot(date) {
  const p=parts(date),hour=Number(p.hour);
  if(hour>=15)return `${p.year}-${p.month}-${p.day}@15`;
  if(hour>=3)return `${p.year}-${p.month}-${p.day}@03`;
  return dayInArgentina(new Date(date.getTime()-86400000))+'@15';
}
export function requireScheduledSlot(env,slot,date) {
  if(!scheduleConfig(env).enabled)fail('AUTOMATIC_BACKUP_DISABLED');
  if(currentSlot(date)!==slot)fail('SCHEDULE_WINDOW_REJECTED');
}
export function checkAutomaticSource(databaseBytes,fileBytes) {
  if(databaseBytes>AUTOMATIC_LIMITS.sourceDatabase||fileBytes>AUTOMATIC_LIMITS.sourceFiles)fail('AUTOMATIC_SOURCE_LIMIT_EXCEEDED');
}
