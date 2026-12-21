import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import pg from 'pg';
import type { Request } from 'express';
// @ts-expect-error Owns new Unix-socket-only PostgreSQL; never uses operating URLs.
import { createDisposableXeniaPostgres } from '../../script/xenia-control-postgres.mjs';
// @ts-expect-error Pure schema exporter.
import { exportXeniaPmsSchema } from '../../script/xenia-pms-schema.mjs';
import { readXeniaPmsConfig } from './config';
import { setupXeniaPms } from './setup';
import { assertCommercialFollowup } from './commercial-followup-schema';
import { COMMERCIAL_FOLLOWUP_SCHEMA_SQL } from '../commercialFollowupSql';
import { COMMERCIAL, XENIA_FOLLOWUP as P, XENIA_FOLLOWUP_ROOT as ROOT } from '../../shared/commercialFollowup';

let fixture: ReturnType<typeof createDisposableXeniaPostgres>, root: pg.Pool;
let access: typeof import('./commercial-followup-access').commercialFollowupRequestAllowed;
let profileAccess: typeof import('./operational-profiles-access').operationalProfileRequestAllowed;
let setPermissions: typeof import('../permissions').setRolePermissionsCacheForTests;
const schema=exportXeniaPmsSchema();
before(async()=>{
  fixture=createDisposableXeniaPostgres();root=new pg.Pool({connectionString:fixture.env.XENIA_CONTROL_DATABASE_URL});
  process.env.DATABASE_URL=fixture.env.XENIA_CONTROL_DATABASE_URL;
  ({commercialFollowupRequestAllowed:access}=await import('./commercial-followup-access'));
  ({operationalProfileRequestAllowed:profileAccess}=await import('./operational-profiles-access'));
  ({setRolePermissionsCacheForTests:setPermissions}=await import('../permissions'));
});
after(async()=>{await (await import('../db')).pool.end();await root?.end();fixture?.close();});
async function installation(enabled=false){
  const name='followup_'+randomUUID().replaceAll('-','');await root.query(`CREATE DATABASE "${name}"`);
  const url=new URL(fixture.env.XENIA_CONTROL_DATABASE_URL);url.pathname='/'+name;
  const env={NODE_ENV:'test',DATABASE_URL:url.href,SESSION_SECRET:randomBytes(40).toString('hex'),XENIA_PMS_MODE:'commercial_validation',XENIA_PMS_TEMPLATE:'custom',XENIA_PMS_OPERATIONS_ENABLED:'true',XENIA_PMS_COMMERCIAL_MODULES_ENABLED:'true',XENIA_PMS_OPERATIONAL_PROFILES_ENABLED:'true',XENIA_PMS_COMMERCIAL_FOLLOWUP_ENABLED:String(enabled),XENIA_PMS_PROPERTY_NAME:'Hotel propio Seguimiento',XENIA_PMS_PROPERTY_ID:randomUUID(),XENIA_PMS_CLIENT_ID:randomUUID(),XENIA_PMS_CLIENT_SECRET:randomBytes(40).toString('hex'),XENIA_PMS_ORIGIN:'http://127.0.0.1:5191',XENIA_CONTROL_ORIGIN:'http://127.0.0.1:4186'};
  const config=readXeniaPmsConfig(env)!;await setupXeniaPms(config,schema);
  return {config,env,pool:new pg.Pool({connectionString:url.href})};
}
test('disabled creates no follow-up tables, and flag alone cannot turn Maran into Xenia',async()=>{
  const {config,pool}=await installation();try{
    assert.equal(config.commercialFollowupEnabled,false);
    assert.equal((await pool.query("SELECT to_regclass('public.commercial_opportunities') AS present")).rows[0].present,null);
    assert.equal(readXeniaPmsConfig({XENIA_PMS_COMMERCIAL_FOLLOWUP_ENABLED:'true'}),undefined);
    assert.throws(()=>readXeniaPmsConfig({XENIA_PMS_MODE:'qa',XENIA_PMS_COMMERCIAL_FOLLOWUP_ENABLED:'true'}),/seguimiento/);
    assert.throws(()=>readXeniaPmsConfig({XENIA_PMS_MODE:'qa',XENIA_PMS_COMMERCIAL_FOLLOWUP_ENABLED:'yes'}),/true o false/);
  }finally{await pool.end();}
});
test('additive activation preserves archived opportunities and opt-outs; repeat preparation never restores revoked grants',async()=>{
  const {config:base,pool}=await installation();const config={...base,commercialFollowupEnabled:true},id=randomUUID();try{
    await pool.query(COMMERCIAL_FOLLOWUP_SCHEMA_SQL);
    await pool.query("INSERT INTO commercial_opportunities(id,name,interest,notes,created_by,created_by_name) VALUES($1,'Consulta conservada','Estadía','Nota original','legacy','Operador original')",[id]);
    await pool.query("INSERT INTO commercial_contact_preferences(contact_key,blocked,note,updated_by) VALUES('email:persona@example.test',true,'No contactar','legacy')");
    const original=(await pool.query('SELECT * FROM commercial_opportunities WHERE id=$1',[id])).rows[0];
    await setupXeniaPms(config,schema);await assertCommercialFollowup(pool,config);
    assert.deepEqual((await pool.query('SELECT * FROM commercial_opportunities WHERE id=$1',[id])).rows[0],original);
    assert.equal((await pool.query('SELECT blocked FROM commercial_contact_preferences')).rows[0].blocked,true);
    assert.equal((await pool.query('SELECT count(*) FROM role_permissions WHERE resource_key=ANY($1::text[])',[Object.values(COMMERCIAL)])).rows[0].count,'0');
    assert.equal((await pool.query("SELECT count(*) FROM role_permissions WHERE role='comercial' AND resource_key=ANY($1::text[])",[Object.values(P)])).rows[0].count,'3');
    await pool.query("DELETE FROM role_permissions WHERE role='manager' AND resource_key=$1",[P.view]);
    await setupXeniaPms(config,schema);
    assert.equal((await pool.query("SELECT count(*) FROM role_permissions WHERE role='manager' AND resource_key=$1",[P.view])).rows[0].count,'0');
    await setupXeniaPms({...config,commercialFollowupEnabled:false},schema);
    assert.deepEqual((await pool.query('SELECT * FROM commercial_opportunities WHERE id=$1',[id])).rows[0],original);
  }finally{await pool.end();}
});
test('wrong binding, frozen property and corrupted physical schema never receive a partial activation',async()=>{
  const {config:base,pool}=await installation();const config={...base,commercialFollowupEnabled:true};try{
    await assert.rejects(setupXeniaPms({...config,propertyId:randomUUID()},schema));
    await pool.query("UPDATE xenia_pms.recovery_state SET state='frozen'");
    await setupXeniaPms(config,schema);
    assert.equal((await pool.query("SELECT to_regclass('xenia_pms.commercial_followup_schema') AS present")).rows[0].present,null);
    await pool.query("UPDATE xenia_pms.recovery_state SET state='ready'");
    await pool.query('CREATE TABLE commercial_opportunities(id uuid PRIMARY KEY)');
    await assert.rejects(setupXeniaPms(config,schema));
    assert.equal((await pool.query("SELECT to_regclass('xenia_pms.commercial_followup_schema') AS present")).rows[0].present,null);
  }finally{await pool.end();}
});
test('enabled tables share the recovery fence and reject invalid indexes',async()=>{
  const {config,pool}=await installation(true);try{
    await pool.query('DROP INDEX commercial_agenda_idx');
    await pool.query('CREATE INDEX commercial_agenda_idx ON commercial_activities(id)');
    await assert.rejects(assertCommercialFollowup(pool,config),/índice válido/);
    await pool.query('DROP INDEX commercial_agenda_idx');
    await pool.query('CREATE INDEX commercial_agenda_idx ON commercial_opportunities(outcome,next_on,id)');
    await assertCommercialFollowup(pool,config);
    await pool.query("UPDATE xenia_pms.recovery_state SET state='frozen'");
    await assert.rejects(pool.query("INSERT INTO commercial_opportunities(id,name,interest,created_by,created_by_name) VALUES($1,'Prueba','Estadía','test','test')",[randomUUID()]),/recuperación/);
  }finally{await pool.end();}
});
test('native permissions, property scope, method allowlist and profiles all gate the experiment',async()=>{
  const {config,pool}=await installation(true);try{
    const req=(role:string,method='GET',path=ROOT,propertyId=config.propertyId)=>({method,path,user:{role},xeniaPmsAccess:{propertyId}} as Request);
    setPermissions(Object.values(P).map(resourceKey=>({role:'comercial',resourceKey})));
    assert.equal(access(req('comercial'),config),true);assert.equal(profileAccess(req('comercial'),config),true);
    assert.equal(access(req('comercial','POST',ROOT+'/preview'),config),true);
    for(const [request,other] of [[req('comercial'),{...config,commercialFollowupEnabled:false}],[req('comercial','GET',ROOT,randomUUID()),config],[req('comercial','DELETE'),config],[req('comercial','POST',ROOT+'/admin'),config],[req('comercial','GET','/api/commercial-followup'),config]] as const)assert.equal(access(request,other),false);
    setPermissions([{role:'xenia_viewer' as any,resourceKey:P.view}]);assert.equal(access(req('xenia_viewer'),config),false);
    setPermissions([]);assert.equal(access(req('comercial'),config),false);assert.equal(profileAccess(req('comercial'),config),false);
  }finally{await pool.end();}
});
