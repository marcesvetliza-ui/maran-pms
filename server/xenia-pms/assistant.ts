import type {Express, Request} from 'express';
import {z} from 'zod';
import type {XeniaPmsConfig} from './config';
import {BUILD_REVISION} from '../buildRevision';
import {supportChatCreateSchema,supportChatMessageSchema} from '../../shared/support-chat';
import type {SupportTicket} from '../../shared/programming-support';

const prefix='/api/xenia/assistant';
const uuid='[0-9a-fA-F-]{36}';
/** The route and owner are server-owned. No browser header grants reviewer rights. */
export function assistantRoute(method:string,path:string) {
  if(method==='GET'&&[prefix+'/usage',prefix+'/cases'].includes(path))return true;
  return method==='POST'&&(path===prefix+'/chat'||new RegExp('^'+prefix+'/cases/'+uuid+'/(chat|close)$').test(path));
}
export function assistantOwner(propertyId:string,principalId:string) {
  if(!z.string().uuid().safeParse(propertyId).success||!z.string().uuid().safeParse(principalId).success)throw Error('Identidad de soporte inválida');
  return 'xenia_'+propertyId.replaceAll('-','')+'_'+principalId.replaceAll('-','');
}
export function assistantConfiguration(env:NodeJS.ProcessEnv) {
  if(env.XENIA_PMS_ASSISTANT_ENABLED!=='true')return;
  const url=new URL(env.XENIA_ASSISTANT_URL||'');
  const secret=env.XENIA_ASSISTANT_SECRET||'',installation=env.XENIA_ASSISTANT_INSTALLATION_ID||'';
  if(url.protocol!=='http:'||!/^xenia-[a-z0-9-]+\.railway\.internal$/.test(url.hostname)||url.username||url.password||url.pathname!=='/'||url.search||url.hash||secret.length<32||secret.includes('${{')||!/^ensayo_[a-f0-9]{32}$/.test(installation))throw Error('Configuración privada del asistente incompleta.');
  if(installation!=='ensayo_'+(env.XENIA_PMS_PROPERTY_ID||'').replaceAll('-','').toLowerCase())throw Error('El asistente pertenece a otra instalación.');
  return {origin:url.origin,secret,installation};
}
export function assistantCase(ticket:SupportTicket) {
  return {id:ticket.id,title:ticket.title,status:ticket.status,
    messages:(ticket.messages||[]).map(m=>({id:m.id,author:m.author==='user'?'user':'assistant',text:m.text,createdAt:m.createdAt,...(m.images?.length?{hasImage:true}:{})})),
    ...(ticket.lastError?{notice:'Tu consulta quedó guardada. El asistente no pudo completar la respuesta; podés reintentar más tarde.'}:{}),
    ...(ticket.humanReviewReason?{notice:'Esta consulta necesita revisión del equipo de Xenia. El asistente no aplica cambios en el PMS.'}:{})};
}
export function registerXeniaAssistant(app:Express,config:XeniaPmsConfig,env:NodeJS.ProcessEnv=process.env,network:typeof fetch=fetch) {
  const connection=assistantConfiguration(env);
  app.use(prefix,(req,res)=>{
    void (async()=>{
      res.set('Cache-Control','private, no-store');
      const access=req.xeniaPmsAccess;
      if(!config.assistantEnabled||!connection)return res.status(404).json({message:'Asistente no habilitado.'});
      if(!access||access.propertyId!==config.propertyId)return res.status(401).json({message:'Ingresá desde Xenia.'});
      if(access.role==='viewer')return res.status(403).json({message:'Tu perfil es de consulta.'});
      // Express strips the mount prefix; originalUrl is not used for forwarding.
      const path=prefix+req.path;
      if(!assistantRoute(req.method,path))return res.status(403).json({message:'Acción no disponible.'});
      if(req.method==='POST'&&req.get('Origin')!==config.origin)return res.status(403).json({message:'Solicitud no validada.'});
      let body:unknown;
      if(req.method==='POST') {
        const schema=path.endsWith('/close')?z.object({requestId:z.string().uuid()}).strict():path===prefix+'/chat'?supportChatCreateSchema:supportChatMessageSchema;
        const parsed=schema.safeParse(req.body);
        if(!parsed.success)return res.status(400).json({message:'Revisá la consulta. Usá hasta 4000 caracteres.'});
        body=parsed.data;
      }
      const upstream=await network(connection.origin+path.slice(prefix.length),{
        method:req.method,redirect:'error',signal:AbortSignal.timeout(10_000),
        headers:{Authorization:'Bearer '+connection.secret,'Content-Type':'application/json',
          'X-Support-User':assistantOwner(access.propertyId,access.principalId),'X-Support-Installation':connection.installation,
          'X-Support-Version':BUILD_REVISION,'X-Support-Mode':'codex','X-Support-Reviewer':'false','X-Support-View-All':'false'},
        ...(body?{body:JSON.stringify(body)}:{})});
      if(!upstream.ok)return res.status([400,404,409,429].includes(upstream.status)?upstream.status:503).json({message:'No se pudo completar la consulta. Tu historial se conserva.'});
      const data=await upstream.json();
      if(path.endsWith('/usage')) {
        const keys=['day','renewsAt','dailyUsd','spentUsd','reservedUsd','remainingUsd','responsesUsed','responsesLimit','paused'] as const;
        return res.json(Object.fromEntries(keys.map(key=>[key,data[key]])));
      }
      return res.status(upstream.status).json(Array.isArray(data)?data.map(assistantCase):assistantCase(data));
    })().catch(()=>res.status(503).json({message:'El asistente no está disponible. El PMS sigue funcionando.'}));
  });
}
