import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {randomUUID} from 'node:crypto';
import {assistantOwner,assistantConfiguration,registerXeniaAssistant} from './assistant';
import {agentConfiguration} from '../../services/programming-assistant/agent/bootstrap';
import type {XeniaPmsConfig} from './config';
const property=randomUUID(),principal=randomUUID();
const config={propertyId:property,assistantEnabled:true,origin:'https://ensayo.qa.xeniapms.com'} as XeniaPmsConfig;
const env={XENIA_PMS_ASSISTANT_ENABLED:'true',XENIA_PMS_PROPERTY_ID:property,XENIA_ASSISTANT_INSTALLATION_ID:'ensayo_'+property.replaceAll('-',''),XENIA_ASSISTANT_URL:'http://xenia-ensayo-assistant.railway.internal:3000',XENIA_ASSISTANT_SECRET:'s'.repeat(40)};
const servers:ReturnType<ReturnType<typeof express>['listen']>[]=[];after(()=>Promise.all(servers.map(s=>new Promise<void>(resolve=>s.close(()=>resolve())))));
async function app(access:unknown,enabled=true,network:typeof fetch=fetch) {
 const a=express();a.use(express.json());a.use((req,_res,next)=>{req.xeniaPmsAccess=access as any;next();});registerXeniaAssistant(a,{...config,assistantEnabled:enabled},env,network);
 const server=a.listen(0,'127.0.0.1');servers.push(server);await new Promise<void>(resolve=>server.once('listening',resolve));return 'http://127.0.0.1:'+(server.address() as any).port+'/api/xenia/assistant';
}
test('private configuration refuses public, unresolved or another installation; disabled is inert',()=>{
 assert.equal(assistantConfiguration({}),undefined);assert.ok(assistantConfiguration(env));
 for(const patch of [{XENIA_ASSISTANT_URL:'https://example.com'},{XENIA_ASSISTANT_URL:'http://evil.railway.internal'},{XENIA_ASSISTANT_SECRET:'${{missing}}'},{XENIA_PMS_PROPERTY_ID:randomUUID()}])assert.throws(()=>assistantConfiguration({...env,...patch}));
 assert.notEqual(assistantOwner(property,principal),assistantOwner(randomUUID(),principal));assert.notEqual(assistantOwner(property,principal),assistantOwner(property,randomUUID()));
});
test('published operator transport derives owner, ignores reviewer and query spoofing, projects private metadata',async()=>{
 const calls:any[]=[];const network=(async(url:any,init:any)=>{calls.push({url,init});return Response.json([{id:randomUUID(),title:'Consulta',status:'received',messages:[{id:randomUUID(),author:'assistant',text:'Respuesta',createdAt:new Date().toISOString()}],createdBy:'private-owner',report:{evidence:[{path:'secret'}]},execution:{secret:'private'},chatRuntime:{model:'internal'}}]);}) as typeof fetch;
 const base=await app({propertyId:property,principalId:principal,role:'reception'},true,network);
 const response=await fetch(base+'/cases?owner=other&viewAll=true',{headers:{'X-Support-Reviewer':'true','X-Support-User':'other'}});assert.equal(response.status,200);
 const value=await response.json();assert.equal(value[0].messages[0].text,'Respuesta');for(const field of ['createdBy','report','execution','chatRuntime'])assert.equal(field in value[0],false);
 assert.equal(calls[0].url,env.XENIA_ASSISTANT_URL+'/cases');assert.equal(calls[0].init.headers['X-Support-User'],assistantOwner(property,principal));assert.equal(calls[0].init.headers['X-Support-Reviewer'],'false');assert.equal(calls[0].init.headers['X-Support-View-All'],'false');
});
test('viewer, missing identity, another property, disabled flag, CSRF and privileged routes never reach the assistant',async()=>{
 let calls=0;const net=(async()=>{calls++;return Response.json({});}) as typeof fetch;
 for(const [access,enabled,status] of [[undefined,true,401],[{propertyId:property,principalId:principal,role:'viewer'},true,403],[{propertyId:randomUUID(),principalId:principal,role:'reception'},true,401],[{propertyId:property,principalId:principal,role:'reception'},false,404]] as const){const base=await app(access,enabled,net);assert.equal((await fetch(base+'/cases')).status,status);}
 const base=await app({propertyId:property,principalId:principal,role:'reception'},true,net);
 for(const path of ['/budget','/alerts/test','/cases/'+randomUUID()+'/decision','/cases/'+randomUUID()+'/analyze'])assert.equal((await fetch(base+path,{method:'POST',headers:{Origin:config.origin}})).status,403);
 assert.equal((await fetch(base+'/chat',{method:'POST',headers:{Origin:'https://wrong.example','Content-Type':'application/json'},body:JSON.stringify({requestId:randomUUID(),text:'Consulta'})})).status,403);
 assert.equal(calls,0);
});
test('retries forward the same idempotency key; client owner fields are rejected',async()=>{
 const bodies:any[]=[];const net=(async(_url:any,init:any)=>{bodies.push(JSON.parse(init.body));return Response.json({id:randomUUID(),title:'Consulta',status:'queued',messages:[]},{status:201});}) as typeof fetch;
 const base=await app({propertyId:property,principalId:principal,role:'housekeeping'},true,net),body={requestId:randomUUID(),text:'Consulta de prueba'};
 const post=(value:any)=>fetch(base+'/chat',{method:'POST',headers:{Origin:config.origin,'Content-Type':'application/json'},body:JSON.stringify(value)});
 assert.equal((await post({...body,owner:'another'})).status,400);assert.equal((await post(body)).status,201);assert.equal((await post(body)).status,201);assert.deepEqual(bodies,[{...body,images:[]},{...body,images:[]}]);
});
test('provider errors do not expose credentials and daily cap is bounded, preserving the old default',async()=>{
 const base=await app({propertyId:property,principalId:principal,role:'reception'},true,(async()=>{throw Error(env.XENIA_ASSISTANT_SECRET);}) as typeof fetch);
 const result=await fetch(base+'/cases');assert.equal(result.status,503);assert.ok(!(await result.text()).includes(env.XENIA_ASSISTANT_SECRET));
 const settings={APP_ENV:'pilot',SUPPORT_AGENT_ENABLED:'true',SUPPORT_CONVERSATIONAL_ENABLED:'true',SUPPORT_INVESTIGATOR:'codex',SUPPORT_CODEX_TRANSPORT:'responses',SUPPORT_INSTALLATION_ID:env.XENIA_ASSISTANT_INSTALLATION_ID};
 assert.equal(agentConfiguration(settings)?.dailyCapMicros,1000000);assert.equal(agentConfiguration({...settings,SUPPORT_AGENT_DAILY_CAP_USD:'0.25'})?.dailyCapMicros,250000);
 for(const cap of ['NaN','2','0','-1','0.001'])assert.throws(()=>agentConfiguration({...settings,SUPPORT_AGENT_DAILY_CAP_USD:cap}));
});
test('capture-only messages retain their retry key and expose only an attachment marker',async()=>{
 const bodies:any[]=[];
 const image={name:'captura.png',dataUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=='};
 const net=(async(_url:any,init:any)=>{bodies.push(JSON.parse(init.body));return Response.json({id:randomUUID(),title:'Captura',status:'received',messages:[{id:randomUUID(),author:'user',text:'Adjunté una captura.',createdAt:new Date().toISOString(),images:[{id:randomUUID(),name:'nombre-privado.png',dataUrl:'private'}]}]},{status:201});}) as typeof fetch;
 const base=await app({propertyId:property,principalId:principal,role:'reception'},true,net);
 const body={requestId:randomUUID(),text:'',images:[image],page:'/planning'};
 for(let i=0;i<2;i++){
  const response=await fetch(base+'/chat',{method:'POST',headers:{Origin:config.origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal(response.status,201);const value=await response.json();assert.equal(value.messages[0].hasImage,true);assert.equal('images' in value.messages[0],false);assert.ok(!JSON.stringify(value).includes('nombre-privado'));
 }
 assert.deepEqual(bodies,[body,body]);
 const viewer=await app({propertyId:property,principalId:principal,role:'viewer'},true,net);
 assert.equal((await fetch(viewer+'/chat',{method:'POST',headers:{Origin:config.origin,'Content-Type':'application/json'},body:JSON.stringify(body)})).status,403);assert.equal(bodies.length,2);
});
