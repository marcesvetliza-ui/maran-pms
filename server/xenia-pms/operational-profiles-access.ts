import type {Express,Request} from 'express';
import {hasPermission} from '../permissions';
import type {XeniaPmsConfig} from './config';
import {isOperationalPropertyRole} from '../../shared/xeniaPropertyRoles';
import {supportedOperationalProfiles,isHousekeepingProfile} from '../../shared/xeniaOperationalProfiles';
import {operationalModuleRequest,operationalBlockWrite} from '../../shared/xeniaOperationalModules';
import {dailyReportRequest} from '../../shared/xeniaDailyReport';
import {XENIA_QA_OPERATE_STAY} from '../../shared/xeniaPms';
import {commercialRoute} from './commercial-access';
import {commercialReportResource} from '../../shared/xeniaCommercialReports';
import {commercialReportRequestAllowed} from './commercial-reports-access';
import {xeniaFollowupRequest} from '../../shared/commercialFollowup';
import {commercialFollowupRequestAllowed} from './commercial-followup-access';
const read=(method:string)=>['GET','HEAD'].includes(method);
const may=(req:Request,key:string)=>hasPermission(req.user?.role||'',key);
/** Additional limits apply only to newly prepared central profiles. Existing
 * property roles keep their current native permission checks and behavior. */
export function operationalProfileRequestAllowed(req:Request,config:XeniaPmsConfig){
 const role=req.user?.role||'';if(!isOperationalPropertyRole(role))return true;
 if(!config.operationalProfilesEnabled||!supportedOperationalProfiles(config).includes(role))return false;
 const path=req.path,method=req.method;
 if(commercialReportResource(method,path))return commercialReportRequestAllowed(req,config);
 if(xeniaFollowupRequest(method,path))return commercialFollowupRequestAllowed(req,config);
 if(read(method)&&['/api/auth/me','/api/permissions/mine','/api/reservation-edit-permission','/api/notifications/unread-count','/api/pos-configs'].includes(path))return true;
 const operational=operationalModuleRequest(method,path);
 if(operational){
  if(role==='housekeeping')return operational==='housekeeping'&&(read(method)&&/^\/api\/housekeeping(?:\/[^/]+)?$/.test(path)&&!['inventory','preparations','planning','availability','staff','daily-report'].includes(path.split('/')[3])||method==='POST'&&/^\/api\/housekeeping\/[^/]+\/(?:start|complete|finish-turn)$/.test(path));
  return true; // module capability, menu, supervisor and assignee guards follow.
 }
 if(dailyReportRequest(method,path))return true;
 if(operationalBlockWrite(method,path))return role!=='housekeeping';
 if(read(method)&&/^\/api\/(maintenance-blocks|maintenance\/blocks)(?:\/[^/]+)?$/.test(path))return may(req,'sidebar:/housekeeping')||may(req,'sidebar:/maintenance');
 if(read(method)&&/^\/api\/(rooms|room-types|bed-types)(?:\/[^/]+)?$/.test(path))return ['sidebar:/rooms','sidebar:/planning','sidebar:/housekeeping','sidebar:/maintenance'].some(key=>may(req,key));
 if(read(method)&&['/api/reservations/check-in','/api/reservations/check-out'].includes(path)&&isHousekeepingProfile(role))return may(req,'sidebar:/housekeeping');
 const commercial=commercialRoute(method,path);
 if(commercial){
  if(!read(method)&&role==='comercial'&&(/\/(payment|payment\/v2|master-payment|check-in-all|check-out-all|allocate-advance|master-payments|charges)(?:\/|$)/.test(path)||['account-payment','group-payment','receipt'].includes(commercial.kind||'')))return false;
  if(commercial.baseLookup&&read(method))return may(req,commercial.resource)||may(req,'sidebar:/admin/cuentas');
  return true; // independent commercial resource and body checks still follow.
 }
 if(read(method)&&path==='/api/guests'&&(role==='ama_de_llaves'||role==='responsable_area'||role==='resp_administracion'))return true;
 if(read(method)&&/^\/api\/(rate-plans|rate-calendar|pricing|packages|countries|nationalities)(?:\/.*)?$/.test(path))return may(req,'sidebar:/planning')||may(req,'sidebar:/rate-plans');
 if(read(method)&&/^\/api\/planning(?:\/.*)?$/.test(path))return may(req,'sidebar:/planning');
 if(read(method)&&/^\/api\/(guests|reservations|cancelled-reservations|reservation-changelog)(?:\/.*)?$/.test(path))return may(req,path.startsWith('/api/guests')?'sidebar:/guests':'sidebar:/reservations');
 if(read(method)&&path.startsWith('/api/dashboard'))return may(req,'sidebar:/');
 if(/^\/api\/(cash|cash-register|cash-shifts|cash-movements|charge-types|charges|payments)(?:\/.*)?$/.test(path)||/^\/api\/reservations\/[^/]+\/(check-in|check-out)$/.test(path))return may(req,XENIA_QA_OPERATE_STAY);
 if(read(method)&&/^\/api\/xenia\/validation\/cash-reconciliations\/[^/]+$/.test(path))return may(req,XENIA_QA_OPERATE_STAY);
 if(!read(method)&&/^\/api\/guests(?:\/[^/]+)?$/.test(path))return may(req,'sidebar:/guests');
 if(!read(method)&&/^\/api\/reservations(?:\/[^/]+(?:\/(cancel|restore|nightly-pricing\/(preview|apply)))?)?$/.test(path))return may(req,'sidebar:/reservations')&&may(req,'reservations:edit-accommodation');
 return false;
}
const pick=(value:any,keys:readonly string[])=>Object.fromEntries(keys.filter(key=>Object.prototype.hasOwnProperty.call(value??{},key)).map(key=>[key,value[key]]));
const roomKeys=['id','roomNumber','roomTypeId','floor','status','bedConfig','bedConfigRevision','allowedBedConfigs','features','maxOccupancy','isVirtual','isActive','housekeepingServiceDate'];
const room=(value:any)=>({...pick(value,roomKeys),...(value?.roomType?{roomType:pick(value.roomType,['id','code','name','baseOccupancy','maxOccupancy'])}:{})});
export function projectOperationalProfileRead(role:string,path:string,body:any){
 const operations=isHousekeepingProfile(role)||role==='maintenance';
 if(operations&&/^\/api\/rooms(?:\/[^/]+)?$/.test(path))return Array.isArray(body)?body.map(room):body&&typeof body==='object'?room(body):body;
 if(!Array.isArray(body))return body;
 if(path==='/api/guests'&&!['jefe_recepcion','comercial'].includes(role))return body.map(value=>pick(value,['id','firstName','lastName','active']));
 if(isHousekeepingProfile(role)&&['/api/reservations/check-in','/api/reservations/check-out'].includes(path))return body.map(value=>({
  ...pick(value,['id','reservationCode','roomId','roomTypeId','status','checkInDate','checkOutDate','earlyCheckIn','earlyCheckInTime','lateCheckOut','lateCheckOutTime','numberOfGuests','bedTypeId','bedTypeNotes']),
  ...(value.room?{room:room(value.room)}:{}),
  ...(role!=='housekeeping'?{...pick(value,['guestId','guestName']),...(value.guest?{guest:pick(value.guest,['id','firstName','lastName'])}:{})}:{})
 }));
 return body;
}
/** Keep the common handlers' selection and validation, exposing only the
 * operational fields these area profiles need from shared lookup endpoints. */
export function registerOperationalProfileReadViews(app:Express){
 app.use((req,res,next)=>{
  const role=req.user?.role||'';
  if(read(req.method)&&isOperationalPropertyRole(role)){
   const path=req.path,json=res.json.bind(res);res.json=((body:any)=>json(res.statusCode>=400?body:projectOperationalProfileRead(role,path,body))) as typeof res.json;
  }
  next();
 });
}
