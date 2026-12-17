import express from 'express';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ensureChannexAriSchema } from '../channex/ariSchema';
import { ensureChannexInboundSchema } from '../channex/inboundSchema';
import { STAGING_URL, addDays } from '../channex/ari';
import type { InboundAssignmentOptions } from '@shared/channexAssignment';
const enabled=!!process.env.DATABASE_URL;
if(enabled){const url=new URL(process.env.DATABASE_URL!);if(!['127.0.0.1','localhost'].includes(url.hostname)||!/test/.test(url.pathname))throw Error('Assignment tests require a local disposable database.');}
let identity='';
vi.mock('../auth',()=>({requireAuth:(req:any,res:any,next:any)=>{if(!identity)return res.sendStatus(401);req.user={id:identity,username:'Synthetic Operator'};next();},requirePermission:()=>{}}));
let pool:typeof import('../db').pool, service:typeof import('../channex/inbound'), manual:typeof import('../channex/manualAssignment');
let arrival:string,departure:string,server:any,base:string,actor:string,reader:string;
const fixtures:any[]=[];
async function fixture(count=1,legacyVat=false,allRooms=false){
 const id=randomUUID(),type=randomUUID(),other=randomUUID(),plan=randomUUID();const f={id,type,other,plan,legacyVat,rev:randomUUID(),booking:randomUUID()};fixtures.push(f);
 for(const [t,name] of [[type,'Synthetic Premium'],[other,'Synthetic Suite']])await pool.query('INSERT INTO room_types(id,code,name,max_occupancy) VALUES($1::text,$1,$2,3)',[t,name]);
 await pool.query("INSERT INTO rate_plans(id,name,room_type_id,base_rate,currency) VALUES($1,'Synthetic USD',$2,999,'USD')",[plan,type]);
 for(let i=0;i<count;i++)for(const t of [type,other])await pool.query("INSERT INTO rooms(id,room_number,room_type_id,floor,status,is_active,is_virtual,max_occupancy) VALUES($1,$2,$3,3,'available',true,false,3)",[`${t}-${i}`,`${t}-${i}`,t]);
 await pool.query("INSERT INTO channex_connections(id,label,environment,channex_property_id,base_url,is_active,created_at) VALUES($1::text,'Synthetic assignment','demo',$1,$2,true,now())",[id,STAGING_URL]);
 await pool.query("INSERT INTO channex_room_type_mappings(id,connection_id,channex_room_type_id,channex_room_type_title,room_type_id,created_at) VALUES($1::text,$1,'remote-type','Original Premium',$2,now())",[id,type]);
 await pool.query("INSERT INTO channex_rate_plan_mappings(id,connection_id,channex_room_type_id,channex_rate_plan_id,channex_rate_plan_title,rate_plan_id,created_at) VALUES($1::text,$1,'remote-type','remote-plan','USD',$2,now())",[id,plan]);
 await pool.query("INSERT INTO channex_ari_settings(connection_id,floor,room_ids,currency,enabled,capture_started_at) VALUES($1,3,$2,'USD',true,now())",[id,allRooms?null:[`${type}-0`]]);
 await pool.query('INSERT INTO channex_inbound_settings(connection_id,enabled,settlement_exchange_rate) VALUES($1,true,1500)',[id]);
 await service.persistInboundRevision(pool,id,payload(f));return f;
}
function payload(f:any,status='new',id=f.rev,stamp='2026-11-16T20:46:00Z',count=1){return {id,attributes:{property_id:f.id,booking_id:f.booking,inserted_at:stamp,status,arrival_date:arrival,departure_date:departure,amount:String(142.04*count),currency:'USD',customer:{name:'Synthetic',surname:'Assignment'},rooms:Array.from({length:count},(_,i)=>(f.legacyVat?{booking_room_id:`remote-${i}`,room_type_id:'remote-type',rate_plan_id:null,occupancy:{adults:2,children:0,infants:0},amount:'142.04',taxes:[{type:'Value Added Tax (VAT)',is_inclusive:false,total_price:'24.65'}],days:{[arrival]:'117.39'}}:{id:`remote-${i}`,room_type_id:'remote-type',rate_plan_id:'remote-plan',occupancy:{adults:2},days:{[arrival]:'142.04'}}))}};}
function request(options:InboundAssignmentOptions,roomId:string,overrides:any={}){return {...{expectedPayloadHash:options.payloadHash,expectedConfigurationHash:options.configurationHash,assignments:{'remote-0':roomId},reason:'Requested room assignment',confirmCategoryChange:false,confirmScopeChange:false,actor:{id:actor,name:'Synthetic Operator'},canOverrideScope:true},...overrides};}
async function state(f:any){return (await pool.query('SELECT r.* FROM reservations r JOIN channex_inbound_rooms l ON l.reservation_id=r.id WHERE l.connection_id=$1 ORDER BY l.remote_room_id',[f.id])).rows;}
async function post(f:any,body:any){const response=await fetch(`${base}/api/channex/connections/${f.id}/inbound/assign/${f.rev}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});return {status:response.status,body:await response.json()};}
describe.skipIf(!enabled)('manual OTA inbox assignment with category warning and audit',()=>{
 beforeAll(async()=>{
  ({pool}=await import('../db'));await ensureChannexAriSchema(pool);await ensureChannexInboundSchema(pool);
  await (await import('../permissions')).loadRolePermissionsCache();
  service=await import('../channex/inbound');manual=await import('../channex/manualAssignment');
  const day=(await pool.query("SELECT (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date::text AS day")).rows[0].day;arrival=addDays(day,25);departure=addDays(arrival,1);
  actor=randomUUID();reader=randomUUID();for(const [id,role] of [[actor,'admin'],[reader,'receptionist']])await pool.query("INSERT INTO system_users(id,username,password,email,full_name,role,is_active,created_at) VALUES($1::text,$1,'synthetic',$1||'@example.invalid','Synthetic',$2,'true',now())",[id,role]);
  const app=express();app.use(express.json());(await import('../channex/inboundRoutes')).registerChannexInboundRoutes(app,pool);server=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>server.once('listening',resolve));base=`http://127.0.0.1:${server.address().port}`;
 },30000);
 afterAll(async()=>{
  if(server)await new Promise<void>(resolve=>server.close(()=>resolve()));
  if(!pool)return;
  for(const f of fixtures){const rows=await state(f);await pool.query('DELETE FROM channex_inbound_settlements WHERE connection_id=$1',[f.id]);await pool.query('DELETE FROM channex_inbound_rooms WHERE connection_id=$1',[f.id]);await pool.query('DELETE FROM channex_inbound_revisions WHERE connection_id=$1',[f.id]);await pool.query('UPDATE channex_ari_settings SET enabled=false WHERE connection_id=$1',[f.id]);await pool.query('DELETE FROM channex_connections WHERE id=$1',[f.id]);
   for(const r of rows){await pool.query('DELETE FROM reservation_changelog WHERE reservation_id=$1',[r.id]);await pool.query('DELETE FROM audit_logs WHERE entity_id=$1',[r.id]);await pool.query('DELETE FROM reservations WHERE id=$1',[r.id]);await pool.query('DELETE FROM guests WHERE id=$1',[r.guest_id]);}
   await pool.query('DELETE FROM audit_logs WHERE details::jsonb->>\'connectionId\'=$1 AND entity_type=\'channex_manual_assignment\'',[f.id]);
   await pool.query('DELETE FROM rooms WHERE room_type_id=ANY($1::text[])',[[f.type,f.other]]);await pool.query('DELETE FROM rate_plans WHERE id=$1',[f.plan]);await pool.query('DELETE FROM room_types WHERE id=ANY($1::text[])',[[f.type,f.other]]);
  }await pool.query('DELETE FROM system_users WHERE id=ANY($1::text[])',[[actor,reader]]);
 },30000);
 it('previews without creating a reservation and limits ordinary managers to the configured scope',async()=>{
  const f=await fixture();const preview=await manual.getInboundAssignmentOptions(f.id,f.rev,false);
  expect(preview.rooms[0].choices.map(r=>r.id)).toEqual([`${f.type}-0`]);expect(preview).toMatchObject({currency:'USD',amount:'142.04',settlementTotal:'213060.00'});expect(await state(f)).toHaveLength(0);
  expect(JSON.stringify(preview)).not.toMatch(/payload"|token|customer|mail/);
 });
 it('assigns an ARS Despegar reservation on the USD feed without FX or a USD repricing default, then applies a peso revision',async()=>{
  const f=await fixture(),raw:any=payload(f),second=addDays(arrival,1);
  Object.assign(raw.attributes,{ota_name:'Despegar',currency:'ARS',amount:'357900.43',departure_date:addDays(arrival,2)});
  raw.attributes.rooms[0].days={[arrival]:'178950.21',[second]:'178950.22'};
  await pool.query('DELETE FROM channex_inbound_revisions WHERE connection_id=$1',[f.id]);
  await pool.query('UPDATE channex_inbound_settings SET settlement_exchange_rate=NULL WHERE connection_id=$1',[f.id]);
  await service.persistInboundRevision(pool,f.id,raw);
  const original=(await pool.query('SELECT payload,payload_hash FROM channex_inbound_revisions WHERE connection_id=$1',[f.id])).rows[0];
  identity=actor;
  const response=await fetch(`${base}/api/channex/connections/${f.id}/inbound/assignment/${f.rev}`);
  expect(response.status).toBe(200);
  const preview=await response.json() as InboundAssignmentOptions;
  expect(preview).toMatchObject({currency:'ARS',amount:'357900.43',exchangeRate:'1.000000',settlementTotal:'357900.43'});
  expect(preview.rooms[0].choices.filter(room=>!room.scopeOverride)).toEqual([expect.objectContaining({id:`${f.type}-0`,scopeOverride:false,categoryChanged:false})]);
  expect((await manual.getInboundAssignmentOptions(f.id,f.rev,false)).rooms[0].choices).toHaveLength(1);
  const result=await service.applyInboundRevision(f.id,f.rev,request(preview,`${f.type}-0`,{canOverrideScope:false}));
  expect(result?.applied).toBe(true);
  const [stay]=await state(f);
  expect(stay).toMatchObject({total_room_amount:'357900.43',rate_plan_id:null,nightly_pricing:[{rateCents:17895021},{rateCents:17895022}]});
  expect((await pool.query('SELECT source_currency,source_total,exchange_rate,settlement_total FROM channex_inbound_settlements WHERE connection_id=$1',[f.id])).rows)
   .toEqual([{source_currency:'ARS',source_total:'357900.43',exchange_rate:'1.000000',settlement_total:'357900.43'}]);
  expect((await pool.query('SELECT payload,payload_hash FROM channex_inbound_revisions WHERE connection_id=$1 AND revision_id=$2',[f.id,f.rev])).rows[0]).toEqual(original);
  const modified=structuredClone(raw);modified.id=randomUUID();modified.attributes.status='modified';modified.attributes.inserted_at='2026-11-17T20:46:00Z';
  modified.attributes.amount='357900.44';modified.attributes.rooms[0].days[second]='178950.23';
  await pool.query('UPDATE channex_inbound_settings SET settlement_exchange_rate=2000 WHERE connection_id=$1',[f.id]);
  await service.persistInboundRevision(pool,f.id,modified);await service.applyInboundRevision(f.id,modified.id);
  expect((await pool.query('SELECT status FROM channex_inbound_revisions WHERE connection_id=$1 AND revision_id=$2',[f.id,modified.id])).rows[0].status).toBe('applied');
  expect((await state(f))[0]).toMatchObject({id:stay.id,total_room_amount:'357900.44',rate_plan_id:null});
  expect((await pool.query('SELECT manual_scope_override FROM channex_inbound_bookings WHERE connection_id=$1',[f.id])).rows[0].manual_scope_override).toBe(false);
  const changed=structuredClone(modified);changed.id=randomUUID();changed.attributes.currency='USD';changed.attributes.inserted_at='2026-11-18T20:46:00Z';
  await service.persistInboundRevision(pool,f.id,changed);await service.applyInboundRevision(f.id,changed.id);
  expect((await pool.query('SELECT review_code FROM channex_inbound_revisions WHERE connection_id=$1 AND revision_id=$2',[f.id,changed.id])).rows[0].review_code).toBe('SOURCE_CURRENCY_CHANGED');
  expect((await state(f))[0].total_room_amount).toBe('357900.44');
 });
 it('settles USD with the explicit quote on an ARS selling feed without attaching a peso selling plan',async()=>{
  const f=await fixture();
  await pool.query("UPDATE channex_ari_settings SET currency='ARS' WHERE connection_id=$1",[f.id]);
  await pool.query("UPDATE rate_plans SET currency='ARS' WHERE id=$1",[f.plan]);
  const preview=await manual.getInboundAssignmentOptions(f.id,f.rev,false);
  expect(preview.rooms[0].choices).toEqual([expect.objectContaining({id:`${f.type}-0`,scopeOverride:false})]);
  expect(preview).toMatchObject({currency:'USD',exchangeRate:'1500.000000',settlementTotal:'213060.00'});
  await service.applyInboundRevision(f.id,f.rev,request(preview,`${f.type}-0`,{canOverrideScope:false}));
  expect((await state(f))[0]).toMatchObject({total_room_amount:'213060.00',rate_plan_id:null});
 });
 it('still requires a USD quote and rejects unsupported source currencies or inconsistent selling mappings',async()=>{
  const f=await fixture();
  await pool.query('UPDATE channex_inbound_settings SET settlement_exchange_rate=NULL WHERE connection_id=$1',[f.id]);
  await expect(manual.getInboundAssignmentOptions(f.id,f.rev,false)).rejects.toMatchObject({code:'SETTLEMENT_RATE_REQUIRED'});
  const raw:any=payload(f);raw.attributes.currency='EUR';
  await pool.query('DELETE FROM channex_inbound_revisions WHERE connection_id=$1',[f.id]);
  await service.persistInboundRevision(pool,f.id,raw);
  await expect(manual.getInboundAssignmentOptions(f.id,f.rev,false)).rejects.toThrow(/moneda/);
  await pool.query('DELETE FROM channex_inbound_revisions WHERE connection_id=$1',[f.id]);
  await service.persistInboundRevision(pool,f.id,payload(f));
  await pool.query('UPDATE channex_inbound_settings SET settlement_exchange_rate=1500 WHERE connection_id=$1',[f.id]);
  await pool.query("UPDATE rate_plans SET currency='ARS' WHERE id=$1",[f.plan]);
  expect((await manual.getInboundAssignmentOptions(f.id,f.rev,false)).rooms[0].choices).toEqual([]);
  expect(await state(f)).toHaveLength(0);
 });
 it('assigns the legacy null-plan VAT shape only after an explicit scoped exception, with exact original and peso totals',async()=>{
  const f=await fixture(1,true);
  await pool.query('UPDATE channex_inbound_settings SET settlement_exchange_rate=1545 WHERE connection_id=$1',[f.id]);
  const original=(await pool.query('SELECT payload,payload_hash FROM channex_inbound_revisions WHERE connection_id=$1',[f.id])).rows[0];
  await service.applyInboundRevision(f.id,f.rev);
  expect(await state(f)).toHaveLength(0);
  expect((await pool.query('SELECT review_code FROM channex_inbound_revisions WHERE connection_id=$1',[f.id])).rows[0].review_code).toBe('MANUAL_ASSIGNMENT_REQUIRED');
  const ordinary=await manual.getInboundAssignmentOptions(f.id,f.rev,false);
  expect(ordinary.rooms[0].choices).toEqual([]);
  identity=actor;
  const response=await fetch(`${base}/api/channex/connections/${f.id}/inbound/assignment/${f.rev}`);
  expect(response.status).toBe(200);
  const preview=await response.json() as InboundAssignmentOptions;
  expect(preview).toMatchObject({amount:'142.04',settlementTotal:'219451.80',rooms:[{ratePlanMissing:true,sourceNetAmount:'117.39',sourceVatAmount:'24.65'}]});
  const body=request(preview,`${f.type}-0`);
  await expect(service.applyInboundRevision(f.id,f.rev,body)).rejects.toMatchObject({code:'MANUAL_SCOPE_CONFIRMATION_REQUIRED'});
  const applied=await service.applyInboundRevision(f.id,f.rev,{...body,confirmScopeChange:true});
  expect(applied?.applied).toBe(true);
  expect((await state(f))[0]).toMatchObject({room_id:`${f.type}-0`,total_room_amount:'219451.80',rate_plan_id:null,nightly_pricing:[{rateCents:21945180}]});
  expect((await pool.query('SELECT source_total,source_rate_plan_id,settlement_total FROM channex_inbound_settlements WHERE connection_id=$1',[f.id])).rows).toEqual([{source_total:'142.04',source_rate_plan_id:null,settlement_total:'219451.80'}]);
  expect((await pool.query('SELECT payload,payload_hash FROM channex_inbound_revisions WHERE connection_id=$1',[f.id])).rows[0]).toEqual(original);
 });
 it('retries and assigns a stored Despegar one-cent rounding review with exact source and peso totals, unchanged payload and audited adjustment',async()=>{
  const f=await fixture(),raw:any=payload(f),second=addDays(arrival,1);
  Object.assign(raw.attributes,{ota_name:'Despegar',currency:'USD',amount:'162.97',departure_date:addDays(arrival,2)});
  Object.assign(raw.attributes.rooms[0],{amount:'162.97',taxes:[],days:{[arrival]:'81.48',[second]:'81.48'}});
  await pool.query('DELETE FROM channex_inbound_revisions WHERE connection_id=$1',[f.id]);
  await pool.query('UPDATE channex_inbound_settings SET settlement_exchange_rate=1545 WHERE connection_id=$1',[f.id]);
  await service.persistInboundRevision(pool,f.id,raw);
  await pool.query("UPDATE channex_inbound_revisions SET status='review',review_code='ROOM_TAX_TOTAL_REQUIRES_REVIEW' WHERE connection_id=$1",[f.id]);
  const original=(await pool.query('SELECT payload,payload_hash FROM channex_inbound_revisions WHERE connection_id=$1',[f.id])).rows[0];
  identity=actor;
  const retried=await fetch(`${base}/api/channex/connections/${f.id}/inbound/retry`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({revisionId:f.rev})});
  expect(retried.status).toBe(200);
  await service.applyInboundRevision(f.id,f.rev);
  expect((await pool.query('SELECT review_code FROM channex_inbound_revisions WHERE connection_id=$1',[f.id])).rows[0].review_code).toBe('MANUAL_ASSIGNMENT_REQUIRED');
  expect(await state(f)).toHaveLength(0);
  identity=actor;
  const response=await fetch(`${base}/api/channex/connections/${f.id}/inbound/assignment/${f.rev}`);
  expect(response.status).toBe(200);
  const preview=await response.json() as InboundAssignmentOptions;
  expect(preview).toMatchObject({currency:'USD',amount:'162.97',settlementTotal:'251788.65',rooms:[{sourceTotal:'162.97',sourceRoundingAmount:'0.01'}]});
  expect(preview.rooms[0].sourceVatAmount).toBeUndefined();
  const body=request(preview,`${f.type}-0`,{canOverrideScope:false});
  await service.applyInboundRevision(f.id,f.rev,body);
  await service.applyInboundRevision(f.id,f.rev,body);
  const stays=await state(f);expect(stays).toHaveLength(1);
  expect(stays[0]).toMatchObject({room_id:`${f.type}-0`,total_room_amount:'251788.65',nightly_pricing:[{rateCents:12590205},{rateCents:12588660}]});
  expect((await pool.query('SELECT source_total,source_nights,settlement_total FROM channex_inbound_settlements WHERE connection_id=$1',[f.id])).rows).toEqual([{source_total:'162.97',source_nights:[{date:arrival,rateCents:8149,discountCents:0},{date:second,rateCents:8148,discountCents:0}],settlement_total:'251788.65'}]);
  expect((await pool.query('SELECT payload,payload_hash FROM channex_inbound_revisions WHERE connection_id=$1',[f.id])).rows[0]).toEqual(original);
  const audit=(await pool.query("SELECT details FROM audit_logs WHERE entity_type='channex_manual_assignment' AND entity_id=$1",[f.rev])).rows;
  expect(audit).toHaveLength(1);expect(JSON.parse(audit[0].details)).toMatchObject({sourceTotal:'162.97',changes:[{sourceRoundingAmount:'0.01'}]});
  expect((await pool.query('SELECT count(*)::int AS n FROM payments WHERE reservation_id=$1',[stays[0].id])).rows[0].n).toBe(0);
  expect((await pool.query('SELECT count(*)::int AS n FROM sales_invoices WHERE reserva_id=$1',[stays[0].id])).rows[0].n).toBe(0);
 });
 it('retries and assigns Booking net plus explicit VAT with a downward cent, preserving source and one audited reservation',async()=>{
  const f=await fixture(),raw:any=payload(f);
  Object.assign(raw.attributes,{ota_name:'BookingCom',amount:'89.75'});
  Object.assign(raw.attributes.rooms[0],{amount:'89.75',days:{[arrival]:'74.18'},
   taxes:[{type:'Value Added Tax (VAT)',is_inclusive:false,total_price:'15.58'}]});
  await pool.query('DELETE FROM channex_inbound_revisions WHERE connection_id=$1',[f.id]);
  await pool.query('UPDATE channex_inbound_settings SET settlement_exchange_rate=1545 WHERE connection_id=$1',[f.id]);
  await service.persistInboundRevision(pool,f.id,raw);
  await pool.query("UPDATE channex_inbound_revisions SET status='review',review_code='ROOM_TAX_TOTAL_REQUIRES_REVIEW' WHERE connection_id=$1",[f.id]);
  const original=(await pool.query('SELECT payload,payload_hash FROM channex_inbound_revisions WHERE connection_id=$1',[f.id])).rows[0];
  identity=actor;
  const retried=await fetch(`${base}/api/channex/connections/${f.id}/inbound/retry`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({revisionId:f.rev})});
  expect(retried.status).toBe(200);
  await service.applyInboundRevision(f.id,f.rev);
  expect(await state(f)).toHaveLength(0);
  expect((await pool.query('SELECT review_code FROM channex_inbound_revisions WHERE connection_id=$1',[f.id])).rows[0].review_code).toBe('MANUAL_ASSIGNMENT_REQUIRED');
  const response=await fetch(`${base}/api/channex/connections/${f.id}/inbound/assignment/${f.rev}`);
  expect(response.status).toBe(200);
  const preview=await response.json() as InboundAssignmentOptions;
  expect(preview).toMatchObject({currency:'USD',amount:'89.75',settlementTotal:'138663.75',rooms:[{sourceTotal:'89.75',sourceNetAmount:'74.18',sourceVatAmount:'15.58',sourceRoundingAmount:'-0.01'}]});
  const body=request(preview,`${f.type}-0`,{canOverrideScope:false});
  await service.applyInboundRevision(f.id,f.rev,body);
  await service.applyInboundRevision(f.id,f.rev,body);
  const stays=await state(f);expect(stays).toHaveLength(1);
  expect(stays[0]).toMatchObject({room_id:`${f.type}-0`,total_room_amount:'138663.75',nightly_pricing:[{rateCents:13866375}]});
  expect((await pool.query('SELECT source_total,source_nights,settlement_total FROM channex_inbound_settlements WHERE connection_id=$1',[f.id])).rows).toEqual([{source_total:'89.75',source_nights:[{date:arrival,rateCents:8975,discountCents:0}],settlement_total:'138663.75'}]);
  expect((await pool.query('SELECT payload,payload_hash FROM channex_inbound_revisions WHERE connection_id=$1',[f.id])).rows[0]).toEqual(original);
  const audit=(await pool.query("SELECT details FROM audit_logs WHERE entity_type='channex_manual_assignment' AND entity_id=$1",[f.rev])).rows;
  expect(audit).toHaveLength(1);expect(JSON.parse(audit[0].details)).toMatchObject({sourceTotal:'89.75',changes:[{sourceRoundingAmount:'-0.01'}]});
  for(const table of ['payments','sales_invoices'])expect((await pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${table==='payments'?'reservation_id':'reserva_id'}=$1`,[stays[0].id])).rows[0].n).toBe(0);
 });
 it('explains an unreconciled tax total at the lookup API and creates no reservation',async()=>{
  const f=await fixture(1,true),raw=payload(f);raw.attributes.rooms[0].taxes![0].total_price='24.64';
  await pool.query('DELETE FROM channex_inbound_revisions WHERE connection_id=$1',[f.id]);
  await service.persistInboundRevision(pool,f.id,raw);
  identity=actor;
  const response=await fetch(`${base}/api/channex/connections/${f.id}/inbound/assignment/${f.rev}`);
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({code:'ROOM_TAX_TOTAL_REQUIRES_REVIEW',error:'El total de la habitación no coincide con las tarifas y el IVA informado por el canal. Revisá el desglose antes de asignar.'});
  expect(await state(f)).toHaveLength(0);
 });
 it('retries and assigns Booking net nights with included VAT once, keeping the exact source and original total',async()=>{
  const f=await fixture(),raw:any=payload(f),end=addDays(arrival,2);
  raw.attributes.departure_date=end;raw.attributes.amount='224.38';
  Object.assign(raw.attributes.rooms[0],{amount:'224.38',days:{[arrival]:'92.72',[addDays(arrival,1)]:'92.72'},
   taxes:[{type:'Value Added Tax (VAT)',is_inclusive:true,total_price:'38.94'}]});
  await pool.query('DELETE FROM channex_inbound_revisions WHERE connection_id=$1',[f.id]);
  await service.persistInboundRevision(pool,f.id,raw);
  const original=(await pool.query('SELECT payload,payload_hash FROM channex_inbound_revisions WHERE connection_id=$1',[f.id])).rows[0];
  // Reproduce a revision put in review by the previous parser, without
  // modifying its immutable source or creating another channel revision.
  await pool.query("UPDATE channex_inbound_revisions SET status='review',review_code='ROOM_TAX_TOTAL_REQUIRES_REVIEW' WHERE connection_id=$1",[f.id]);
  identity=actor;
  const retry=await fetch(`${base}/api/channex/connections/${f.id}/inbound/retry`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({revisionId:f.rev})});
  expect(retry.status).toBe(200);
  await service.applyInboundRevision(f.id,f.rev);
  expect((await pool.query('SELECT review_code FROM channex_inbound_revisions WHERE connection_id=$1',[f.id])).rows[0].review_code).toBe('MANUAL_ASSIGNMENT_REQUIRED');
  expect(await state(f)).toHaveLength(0);
  const response=await fetch(`${base}/api/channex/connections/${f.id}/inbound/assignment/${f.rev}`);
  expect(response.status).toBe(200);
  const preview=await response.json() as InboundAssignmentOptions;
  expect(preview).toMatchObject({amount:'224.38',settlementTotal:'336570.00',rooms:[{sourceNetAmount:'185.44',sourceVatAmount:'38.94'}]});
  const {actor:_actor,canOverrideScope:_scope,...body}=request(preview,`${f.type}-0`);
  expect(await post(f,body)).toMatchObject({status:200,body:{applied:true,replayed:false}});
  expect(await post(f,body)).toMatchObject({status:200,body:{applied:true,replayed:true}});
  const rows=await state(f);expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({room_id:`${f.type}-0`,check_out_date:end,total_room_amount:'336570.00',
   nightly_pricing:[{rateCents:16828500},{rateCents:16828500}]});
  expect((await pool.query('SELECT source_total,source_currency,settlement_total FROM channex_inbound_settlements WHERE connection_id=$1',[f.id])).rows).toEqual([{source_total:'224.38',source_currency:'USD',settlement_total:'336570.00'}]);
  expect((await pool.query('SELECT payload,payload_hash FROM channex_inbound_revisions WHERE connection_id=$1',[f.id])).rows[0]).toEqual(original);
  expect((await pool.query('SELECT id FROM payments WHERE reservation_id=$1',[rows[0].id])).rows).toHaveLength(0);
  expect((await pool.query('SELECT id FROM sales_invoices WHERE reserva_id=$1',[rows[0].id])).rows).toHaveLength(0);
 });
 it('requires advance category and scope confirmations, then preserves channel price, conversion and immutable source',async()=>{
  const f=await fixture();const before=(await pool.query('SELECT payload,payload_hash FROM channex_inbound_revisions WHERE connection_id=$1',[f.id])).rows[0];
  const options=await manual.getInboundAssignmentOptions(f.id,f.rev,true),body=request(options,`${f.other}-0`);
  await expect(service.applyInboundRevision(f.id,f.rev,body)).rejects.toMatchObject({code:'CATEGORY_CHANGE_CONFIRMATION_REQUIRED'});
  await expect(service.applyInboundRevision(f.id,f.rev,{...body,confirmCategoryChange:true})).rejects.toMatchObject({code:'MANUAL_SCOPE_CONFIRMATION_REQUIRED'});expect(await state(f)).toHaveLength(0);
  const result=await service.applyInboundRevision(f.id,f.rev,{...body,confirmCategoryChange:true,confirmScopeChange:true});expect(result?.applied).toBe(true);
  const [stay]=await state(f);expect(stay).toMatchObject({room_id:`${f.other}-0`,room_type_id:f.other,total_room_amount:'213060.00',rate_plan_id:null,number_of_guests:2});
  expect((await pool.query('SELECT payload,payload_hash FROM channex_inbound_revisions WHERE connection_id=$1',[f.id])).rows[0]).toEqual(before);
  const audit=(await pool.query("SELECT user_id,details FROM audit_logs WHERE entity_type='channex_manual_assignment' AND entity_id=$1",[f.rev])).rows[0];expect(audit.user_id).toBe(actor);expect(JSON.parse(audit.details)).toMatchObject({reason:body.reason,currency:'USD',sourceTotal:'142.04',changes:[{selected:{categoryId:f.other,categoryChanged:true}}]});
  expect((await pool.query('SELECT room_ids FROM channex_ari_settings WHERE connection_id=$1',[f.id])).rows[0].room_ids).toEqual([`${f.type}-0`]);
  expect((await pool.query('SELECT source_total,exchange_rate,settlement_total FROM channex_inbound_settlements WHERE connection_id=$1',[f.id])).rows).toEqual([{source_total:'142.04',exchange_rate:'1500.000000',settlement_total:'213060.00'}]);
  expect((await pool.query('SELECT id FROM payments WHERE reservation_id=$1',[stay.id])).rows).toHaveLength(0);
 });
 it('rejects stale quotations and rooms that became occupied, without partial application',async()=>{
  const f=await fixture();const options=await manual.getInboundAssignmentOptions(f.id,f.rev,true),body=request(options,`${f.type}-0`);
  await pool.query('UPDATE channex_inbound_settings SET settlement_exchange_rate=1600 WHERE connection_id=$1',[f.id]);await expect(service.applyInboundRevision(f.id,f.rev,body)).rejects.toMatchObject({code:'ASSIGNMENT_PREVIEW_CHANGED'});expect(await state(f)).toHaveLength(0);
  const fresh=await manual.getInboundAssignmentOptions(f.id,f.rev,true);await pool.query("UPDATE rooms SET status='maintenance' WHERE id=$1",[`${f.type}-0`]);await expect(service.applyInboundRevision(f.id,f.rev,request(fresh,`${f.type}-0`))).rejects.toMatchObject({code:'ASSIGNMENT_ROOM_UNAVAILABLE'});expect(await state(f)).toHaveLength(0);
 });
 it('rejects a pending older revision when a cancellation arrived after the preview',async()=>{
  const f=await fixture();const options=await manual.getInboundAssignmentOptions(f.id,f.rev,true);await service.persistInboundRevision(pool,f.id,payload(f,'cancelled',randomUUID(),'2026-11-16T21:00:00Z'));
  await expect(service.applyInboundRevision(f.id,f.rev,request(options,`${f.type}-0`))).rejects.toMatchObject({code:'ASSIGNMENT_REVISION_CHANGED'});expect(await state(f)).toHaveLength(0);
 });
 it('serializes repeated confirmation and records only one reservation and one manual audit',async()=>{
  const f=await fixture();const options=await manual.getInboundAssignmentOptions(f.id,f.rev,true),body=request(options,`${f.type}-0`);
  const results=await Promise.all([service.applyInboundRevision(f.id,f.rev,body),service.applyInboundRevision(f.id,f.rev,body)]);expect(results.map(r=>r?.replayed).sort()).toEqual([false,true]);expect(await state(f)).toHaveLength(1);expect((await pool.query("SELECT id FROM audit_logs WHERE entity_type='channex_manual_assignment' AND entity_id=$1",[f.rev])).rows).toHaveLength(1);
 });
 it('requires review for later changes to an exceptional category but can apply a cancellation safely',async()=>{
  const f=await fixture();const options=await manual.getInboundAssignmentOptions(f.id,f.rev,true);await service.applyInboundRevision(f.id,f.rev,request(options,`${f.other}-0`,{confirmCategoryChange:true,confirmScopeChange:true}));
  const edit=payload(f,'modified',randomUUID(),'2026-11-16T21:00:00Z');await service.persistInboundRevision(pool,f.id,edit);await service.applyInboundRevision(f.id,edit.id);expect((await pool.query('SELECT review_code FROM channex_inbound_revisions WHERE connection_id=$1 AND revision_id=$2',[f.id,edit.id])).rows[0].review_code).toBe('MANUAL_ASSIGNMENT_REQUIRES_REVIEW');expect((await state(f))[0].room_id).toBe(`${f.other}-0`);
  const cancel=payload(f,'cancelled',randomUUID(),'2026-11-16T22:00:00Z');await service.persistInboundRevision(pool,f.id,cancel);await service.applyInboundRevision(f.id,cancel.id);expect((await state(f))[0].status).toBe('cancelled');
 });
 it('uses role permissions at the API and rejects forged operator or permission fields',async()=>{
  const f=await fixture();const options=await manual.getInboundAssignmentOptions(f.id,f.rev,true),body=request(options,`${f.type}-0`);const {actor:ignored,canOverrideScope:ignored2,...clean}=body;
  identity=reader;expect((await post(f,clean)).status).toBe(403);
  identity=actor;expect((await post(f,body)).status).toBe(400);expect((await post(f,{...clean,reason:' '})).status).toBe(400);
  expect(await post(f,clean)).toMatchObject({status:200,body:{applied:true}});expect((await state(f))).toHaveLength(1);
 });
 it('lets a booking operator assign eight rooms for eleven guests with a separate exception grant, never configuration access',async()=>{
  const permissions=await import('../permissions');
  const grants=[{role:'receptionist',resourceKey:'api:ota:bookings'}];
  const preview=async(f:any)=>{const response=await fetch(`${base}/api/channex/connections/${f.id}/inbound/assignment/${f.rev}`);return {status:response.status,data:await response.json()};};
  identity=reader;
  try{
   permissions.setRolePermissionsCacheForTests(grants);
   const f=await fixture(8),raw:any=payload(f,'new',f.rev,'2026-11-16T20:46:00Z',8);
   [2,2,1,1,1,1,2,1].forEach((adults,i)=>{raw.attributes.rooms[i].occupancy={adults};});
   await pool.query('DELETE FROM channex_inbound_revisions WHERE connection_id=$1',[f.id]);await service.persistInboundRevision(pool,f.id,raw);
   const limited=await preview(f);expect(limited.status).toBe(200);expect(limited.data.canOverrideScope).toBe(false);
   expect(limited.data.rooms.every((r:any)=>r.choices.length===1)).toBe(true);
   permissions.setRolePermissionsCacheForTests([...grants,{role:'receptionist',resourceKey:'api:ota:assignmentExceptions'}]);
   const expanded=await preview(f);expect(expanded.status).toBe(200);expect(expanded.data.canOverrideScope).toBe(true);
   expect(expanded.data.rooms.reduce((sum:number,r:any)=>sum+r.occupancy,0)).toBe(11);
   const assignments=Object.fromEntries(expanded.data.rooms.map((r:any,i:number)=>[r.key,`${f.type}-${i}`]));
   const {actor:_actor,canOverrideScope:_scope,...body}=request(expanded.data,`${f.type}-0`,{assignments});
   expect(await post(f,body)).toMatchObject({status:400,body:{code:'MANUAL_SCOPE_CONFIRMATION_REQUIRED'}});expect(await state(f)).toHaveLength(0);
   const response=await fetch(`${base}/api/channex/connections/${f.id}/inbound`,{method:'PATCH',headers:{'content-type':'application/json'},body:'{}'});expect(response.status).toBe(403);await response.text();
   expect(await post(f,{...body,confirmScopeChange:true})).toMatchObject({status:200,body:{applied:true}});expect(await state(f)).toHaveLength(8);
   expect((await pool.query("SELECT details::jsonb->>'reason' AS reason FROM audit_logs WHERE entity_type='channex_manual_assignment' AND entity_id=$1",[f.rev])).rows).toEqual([{reason:'Requested room assignment'}]);
   const second=await fixture(2),options=(await preview(second)).data;
   const {actor:_a,canOverrideScope:_s,...exception}=request(options,`${second.type}-1`,{confirmScopeChange:true});
   permissions.setRolePermissionsCacheForTests([...grants,{role:'receptionist',resourceKey:'api:ota:config'}]);
   expect((await preview(second)).data.canOverrideScope).toBe(false);
   expect(await post(second,exception)).toMatchObject({status:409,body:{code:'ASSIGNMENT_ROOM_UNAVAILABLE'}});expect(await state(second)).toHaveLength(0);
   permissions.setRolePermissionsCacheForTests([{role:'receptionist',resourceKey:'api:ota:assignmentExceptions'}]);
   expect((await preview(second)).status).toBe(403);expect((await post(second,exception)).status).toBe(403);
  }finally{identity=actor;await permissions.loadRolePermissionsCache();}
 },20000);
 it('keeps a new booking in the inbox even when a mapped room is available',async()=>{
  const f=await fixture(2);await service.applyInboundRevision(f.id,f.rev);expect(await state(f)).toHaveLength(0);expect((await pool.query('SELECT review_code FROM channex_inbound_revisions WHERE connection_id=$1',[f.id])).rows[0].review_code).toBe('MANUAL_ASSIGNMENT_REQUIRED');
  const preview=await manual.getInboundAssignmentOptions(f.id,f.rev,false);expect(preview.rooms[0].choices.map(r=>r.id)).toEqual([`${f.type}-0`]);
  await pool.query("UPDATE rooms SET status='maintenance' WHERE id=$1",[`${f.type}-0`]);expect((await manual.getInboundAssignmentOptions(f.id,f.rev,false)).rooms[0].choices).toEqual([]);
 });
 it('holds availability before assignment and replaces the hold with the chosen room without double counting',async()=>{
  const f=await fixture(2,false,true),{buildAriValues}=await import('../channex/ari');
  const availability=async()=>{const c=await pool.connect();try{return (await buildAriValues(c,{id:f.id,channex_property_id:f.id,floor:3,room_ids:null,currency:'USD'},[{id:'manual-hold',kind:'availability',date_from:arrival,date_to:arrival,room_type_id:f.type,rate_plan_id:null,attempts:0}],arrival))[0].availability;}finally{c.release();}};
  expect(await availability()).toBe(1);const before=(await pool.query('SELECT payload,payload_hash FROM channex_inbound_revisions WHERE connection_id=$1',[f.id])).rows[0];
  await service.applyInboundRevision(f.id,f.rev);expect(await state(f)).toHaveLength(0);expect(await availability()).toBe(1);
  const options=await manual.getInboundAssignmentOptions(f.id,f.rev,false);await service.applyInboundRevision(f.id,f.rev,request(options,`${f.type}-1`));
  expect((await state(f))[0].room_id).toBe(`${f.type}-1`);expect(await availability()).toBe(1);expect((await pool.query('SELECT payload,payload_hash FROM channex_inbound_revisions WHERE connection_id=$1',[f.id])).rows[0]).toEqual(before);
 });
 it('keeps disjoint Executive and Twin quotas separate while reception chooses the actual room',async()=>{
  const f=await fixture(2,false,true),{buildAriValues}=await import('../channex/ari');
  await pool.query('UPDATE channex_ari_settings SET enabled=false WHERE connection_id=$1',[f.id]);await pool.query('UPDATE channex_inbound_settings SET enabled=false WHERE connection_id=$1',[f.id]);
  await pool.query('UPDATE channex_room_type_mappings SET room_ids=$2::text[] WHERE connection_id=$1',[f.id,[`${f.type}-0`]]);
  await pool.query("INSERT INTO channex_room_type_mappings(connection_id,channex_room_type_id,channex_room_type_title,room_type_id,room_ids,created_at)VALUES($1,'remote-twin','Twin',$2,$3::text[],now())",[f.id,f.type,[`${f.type}-1`]]);
  await pool.query('UPDATE channex_ari_settings SET enabled=true WHERE connection_id=$1',[f.id]);await pool.query('UPDATE channex_inbound_settings SET enabled=true WHERE connection_id=$1',[f.id]);
  const availability=async()=>{const c=await pool.connect();try{return (await buildAriValues(c,{id:f.id,channex_property_id:f.id,floor:3,room_ids:null,currency:'USD'},[{id:'split-hold',kind:'availability',date_from:arrival,date_to:arrival,room_type_id:f.type,rate_plan_id:null,attempts:0}],arrival)).map(v=>[v.room_type_id,v.availability]);}finally{c.release();}};
  await service.applyInboundRevision(f.id,f.rev);expect(await availability()).toEqual([['remote-twin',1],['remote-type',0]]);
  const options=await manual.getInboundAssignmentOptions(f.id,f.rev,true);await service.applyInboundRevision(f.id,f.rev,request(options,`${f.type}-1`,{confirmScopeChange:true}));
  expect(await availability()).toEqual([['remote-twin',0],['remote-type',1]]);
 });
 it('releases an unassigned booking on a minimal cancellation without creating a PMS reservation',async()=>{
  const f=await fixture(),{buildAriValues}=await import('../channex/ari');await service.applyInboundRevision(f.id,f.rev);
  const cancelled={id:randomUUID(),attributes:{property_id:f.id,booking_id:f.booking,inserted_at:'2026-11-16T22:00:00Z',status:'cancelled'}};
  await service.persistInboundRevision(pool,f.id,cancelled);await service.applyInboundRevision(f.id,cancelled.id);expect(await state(f)).toHaveLength(0);
  const c=await pool.connect();try{const values=await buildAriValues(c,{id:f.id,channex_property_id:f.id,floor:3,room_ids:[`${f.type}-0`],currency:'USD'},[{id:'cancel-hold',kind:'availability',date_from:arrival,date_to:arrival,room_type_id:f.type,rate_plan_id:null,attempts:0}],arrival);expect(values[0].availability).toBe(1);}finally{c.release();}
 });
 it('does not move an assigned stay to a different free room when a modified date conflicts',async()=>{
  const f=await fixture(2,false,true),options=await manual.getInboundAssignmentOptions(f.id,f.rev,false);await service.applyInboundRevision(f.id,f.rev,request(options,`${f.type}-1`));
  const changed=payload(f,'modified',randomUUID(),'2026-11-16T22:00:00Z');
  await pool.query("INSERT INTO maintenance_blocks(room_id,block_from,block_to,blocked_by)VALUES($1,$2,$3,'synthetic')",[`${f.type}-1`,arrival,departure]);
  try{await service.persistInboundRevision(pool,f.id,changed);await service.applyInboundRevision(f.id,changed.id);expect((await state(f))[0].room_id).toBe(`${f.type}-1`);expect((await pool.query('SELECT status FROM channex_inbound_revisions WHERE connection_id=$1 AND revision_id=$2',[f.id,changed.id])).rows[0].status).toBe('review');}finally{await pool.query('DELETE FROM maintenance_blocks WHERE room_id=$1',[`${f.type}-1`]);}
 });
 it('rolls back every unit, guest, link and settlement when mandatory manual audit fails',async()=>{
  const f=await fixture(2);const revision=payload(f,'new',f.rev,'2026-11-16T20:46:00Z',2);
  // Replace the not-yet-applied fixture with a genuine multi-room source.
  await pool.query('DELETE FROM channex_inbound_revisions WHERE connection_id=$1',[f.id]);await service.persistInboundRevision(pool,f.id,revision);
  const options=await manual.getInboundAssignmentOptions(f.id,f.rev,true),body=request(options,`${f.type}-0`,{assignments:{'remote-0':`${f.type}-0`,'remote-1':`${f.type}-1`},confirmScopeChange:true});
  const count=(await pool.query("SELECT count(*)::int AS n FROM guests WHERE first_name='Synthetic' AND last_name='Assignment'")).rows[0].n;
  const trigger='fail_ota_assignment_'+f.id.replaceAll('-','');
  await pool.query(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.entity_type='channex_manual_assignment' AND NEW.entity_id='${f.rev}' THEN RAISE EXCEPTION 'synthetic audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER ${trigger} BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
  try{await expect(service.applyInboundRevision(f.id,f.rev,body)).rejects.toThrow();}finally{await pool.query(`DROP TRIGGER ${trigger} ON audit_logs; DROP FUNCTION ${trigger}()`);}
  expect(await state(f)).toHaveLength(0);expect((await pool.query('SELECT reservation_id FROM channex_inbound_settlements WHERE connection_id=$1',[f.id])).rows).toHaveLength(0);
  expect((await pool.query("SELECT count(*)::int AS n FROM guests WHERE first_name='Synthetic' AND last_name='Assignment'")).rows[0].n).toBe(count);
  expect((await pool.query('SELECT status FROM channex_inbound_revisions WHERE connection_id=$1',[f.id])).rows[0].status).toBe('pending');
  expect((await service.applyInboundRevision(f.id,f.rev,body))?.applied).toBe(true);expect(await state(f)).toHaveLength(2);
 });
 it('does not bypass an overlapping physical reservation even after accepting a group warning',async()=>{
  const f=await fixture();const options=await manual.getInboundAssignmentOptions(f.id,f.rev,true);
  const otherBooking={...f,booking:randomUUID(),rev:randomUUID()};await service.persistInboundRevision(pool,f.id,payload(otherBooking));
  const otherOptions=await manual.getInboundAssignmentOptions(f.id,otherBooking.rev,true);await service.applyInboundRevision(f.id,otherBooking.rev,request(otherOptions,`${f.type}-0`));
  await expect(service.applyInboundRevision(f.id,f.rev,request(options,`${f.type}-0`,{overrideTentativeGroupWarning:true}))).rejects.toMatchObject({code:'ASSIGNMENT_ROOM_UNAVAILABLE'});expect(await state(f)).toHaveLength(1);
 });

 it.each(['blocked','confirmed'])('confirms an unassigned %s group commitment once through the inbox API',async status=>{
  const f=await fixture();const options=await manual.getInboundAssignmentOptions(f.id,f.rev,true),body=request(options,`${f.type}-0`);const {actor:ignored,canOverrideScope:ignored2,...clean}=body;
  const group=randomUUID();await pool.query("INSERT INTO groups(id,group_code,name,status,check_in_date,check_out_date,created_at) VALUES($1::text,$1,'Synthetic unassigned commitment',$4,$2,$3,now())",[group,arrival,departure,status]);
  await pool.query('INSERT INTO group_room_blocks(id,group_id,room_type_id,quantity) VALUES($1,$2,$3,1)',[randomUUID(),group,f.type]);
  identity=actor;
  try{
   await service.applyInboundRevision(f.id,f.rev);expect(await state(f)).toHaveLength(0);
   expect((await pool.query('SELECT status FROM channex_inbound_revisions WHERE connection_id=$1 AND revision_id=$2',[f.id,f.rev])).rows[0].status).toBe('review');
   const warning=await post(f,clean);expect(warning).toMatchObject({status:409,body:{code:'GROUP_BLOCK_WARNING',canOverride:true}});expect(await state(f)).toHaveLength(0);
   expect(warning.body.warning.warnings).toEqual(expect.arrayContaining([expect.objectContaining({groupId:group,groupStatus:status})]));
   expect(await post(f,{...clean,overrideTentativeGroupWarning:true})).toMatchObject({status:200,body:{applied:true}});expect(await state(f)).toHaveLength(1);
   expect((await pool.query('SELECT quantity FROM group_room_blocks WHERE group_id=$1',[group])).rows).toEqual([{quantity:1}]);
  }finally{await pool.query('DELETE FROM group_room_blocks WHERE group_id=$1',[group]);await pool.query('DELETE FROM groups WHERE id=$1',[group]);}
 });

});
