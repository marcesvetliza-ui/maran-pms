import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
// @ts-expect-error Owned Unix-only fixture; never reads an operating URL.
import {createDisposableXeniaPostgres} from '../../script/xenia-control-postgres.mjs';
import {readControlConfig} from './config';
import {setupControl} from './setup';
import {createControlApp} from './app';
import {pkceChallenge} from './pms';
import type {Principal,PropertyRole} from './store';
import {XENIA_OPERATIONAL_PROPERTY_ROLES,XENIA_PROPERTY_ROLE_CATALOG} from '../../shared/xeniaPropertyRoles';
let fixture:ReturnType<typeof createDisposableXeniaPostgres>,control:Awaited<ReturnType<typeof createControlApp>>,owner:Principal,admin:Principal,organizationId:string;
const password='Cuenta ficticia '+randomBytes(24).toString('hex'),revision='b'.repeat(40);
const roles=['jefe_recepcion','ama_de_llaves','housekeeping','maintenance','responsable_area','resp_administracion','comercial'] as PropertyRole[];
before(async()=>{fixture=createDisposableXeniaPostgres();const config=readControlConfig(fixture.env);await setupControl(config);control=await createControlApp(config);owner=(await control.store.credentials('admin.demo'))!;organizationId=(await control.store.createOrganization(owner,'Cliente de perfiles descartable')).id;
 const result=await control.customers.createAdministrator(owner,organizationId,{requestId:randomUUID(),username:'admin.perfiles',name:'Administración de perfiles',password});admin=(await control.store.principal(result.id))!;});
after(async()=>{await control?.store.close();fixture?.close();});
async function property(supported:PropertyRole[]=roles){
 const p=await control.store.createProperty(owner,{organizationId,name:'Hotel de perfiles',slug:'perfil-'+randomUUID().slice(0,10),modules:['lodging'],storageKind:'pms',requestId:randomUUID()});
 const i=await control.pms.configure(owner,p.id,'http://127.0.0.1:'+String(20000+Math.floor(Math.random()*30000)),'custom','commercial_validation');
 const credential=(await control.pms.authenticate(i.clientId,i.clientSecret)).credentialVersion;
 const ready={databaseId:randomUUID(),propertyId:p.id,revision,template:'custom' as const,mode:'commercial_validation' as const,operationsEnabled:true,runtimeId:randomUUID(),operationalRoles:supported};
 await control.pms.ready(i.clientId,credential,ready);return {p,i,credential,ready};
}
async function person(propertyId:string,role:PropertyRole){const result=await control.customers.createStaff(admin,organizationId,{requestId:randomUUID(),username:'perfil.'+randomUUID().slice(0,12),name:'Colaborador ficticio',password,propertyIds:[propertyId],role});return (await control.store.principal(result.id))!;}
async function lease(actor:Principal,clientId:string){const verifier=randomBytes(32).toString('base64url'),grant=await control.pms.grant(actor,clientId,pkceChallenge(verifier));return control.pms.exchange(clientId,grant.code,verifier);}
test('named profiles require an announced ready PMS; unavailable areas and generic demos cannot receive them',async()=>{
 const {p}=await property(['housekeeping']);
 for(const role of roles){if(role==='housekeeping')continue;await assert.rejects(person(p.id,role),(e:any)=>e.status===409);}
 const worker=await person(p.id,'housekeeping');assert.equal((await control.store.properties(worker))[0].role,'housekeeping');
 const demo=(await control.store.properties(owner)).find(p=>p.storageKind==='demo')!;
 await assert.rejects(control.store.assign(owner,demo.id,worker.id,'housekeeping'),(e:any)=>e.status===409);
 assert.deepEqual((await control.store.central.query('SELECT role FROM xenia_control.memberships WHERE principal_id=$1',[worker.id])).rows,[{role:'housekeeping'}]);
 for(const role of ['restaurant','spa','events','resp_deposito'] as PropertyRole[])await assert.rejects(person(p.id,role),(e:any)=>e.status===409);
});
test('all prepared operational profiles keep their property identity and never become customer or platform administrators',async()=>{
 const {p,i}=await property();for(const role of roles){const worker=await person(p.id,role);const issued=await lease(worker,i.clientId);assert.equal(issued.identity.role,role);assert.equal(issued.identity.propertyId,p.id);assert.equal(worker.platformAdmin,false);await assert.rejects(control.customers.organizations(worker).then(rows=>{if(rows.length)throw Error('unexpected organizations');return control.customers.users(worker,organizationId);}),(e:any)=>e.status===403||e.status===404);}
 assert.equal((await control.store.central.query('SELECT count(*) FROM xenia_control.organization_administrators WHERE organization_id=$1',[organizationId])).rows[0].count,'1');
 assert.equal(XENIA_PROPERTY_ROLE_CATALOG.length,14);assert.ok(!XENIA_PROPERTY_ROLE_CATALOG.some(p=>['owner','admin','customer_admin'].includes(p.id)));
});
test('platform and customer role changes permanently invalidate the old lease while another property stays available',async()=>{
 const a=await property(),b=await property(),worker=await person(a.p.id,'housekeeping');await control.customers.assign(admin,organizationId,worker.id,b.p.id,'maintenance');
 const old=await lease(worker,a.i.clientId),other=await lease(worker,b.i.clientId);
 await control.store.assign(owner,a.p.id,worker.id,'maintenance');await assert.rejects(control.pms.introspect(a.i.clientId,old.leaseToken));
 await control.store.assign(owner,a.p.id,worker.id,'housekeeping');await assert.rejects(control.pms.introspect(a.i.clientId,old.leaseToken));
 const active=await lease(worker,a.i.clientId);await control.customers.assign(admin,organizationId,worker.id,a.p.id,'ama_de_llaves');await assert.rejects(control.pms.introspect(a.i.clientId,active.leaseToken));
 await control.customers.assign(admin,organizationId,worker.id,a.p.id,'housekeeping');await assert.rejects(control.pms.introspect(a.i.clientId,active.leaseToken));
 assert.equal((await control.pms.introspect(b.i.clientId,other.leaseToken)).identity.role,'maintenance');
 const revoked=await lease(worker,a.i.clientId);await control.store.revoke(owner,a.p.id,worker.id);await control.store.assign(owner,a.p.id,worker.id,'housekeeping');await assert.rejects(control.pms.introspect(a.i.clientId,revoked.leaseToken));
 assert.equal((await control.pms.introspect(b.i.clientId,other.leaseToken)).identity.role,'maintenance');
});
test('withdrawing a supported profile invalidates its issued tokens and reannouncement does not revive them',async()=>{
 const {p,i,credential,ready}=await property(),worker=await person(p.id,'housekeeping'),issued=await lease(worker,i.clientId);
 await control.pms.ready(i.clientId,credential,{...ready,operationalRoles:[]});await assert.rejects(control.pms.introspect(i.clientId,issued.leaseToken));await assert.rejects(lease(worker,i.clientId));
 await assert.rejects(control.customers.assign(admin,organizationId,worker.id,p.id,'housekeeping'),(e:any)=>e.status===409);
 await control.pms.ready(i.clientId,credential,ready);await assert.rejects(control.pms.introspect(i.clientId,issued.leaseToken));assert.equal((await lease(worker,i.clientId)).identity.role,'housekeeping');
});
test('foreign organization authority and an incompatible readiness envelope cannot publish or assign profiles',async()=>{
 const {p,i,credential,ready}=await property();const worker=await person(p.id,'reception');
 const foreign=(await control.store.createOrganization(owner,'Otro cliente de perfiles')).id;
 await assert.rejects(control.customers.assign(admin,foreign,worker.id,p.id,'housekeeping'),(e:any)=>e.status===403||e.status===404);
 for(const wrong of [{...ready,propertyId:randomUUID()},{...ready,mode:'qa' as const},{...ready,operationalRoles:['owner']},{...ready,operationsEnabled:false}])await assert.rejects(control.pms.ready(i.clientId,credential,wrong));
 assert.deepEqual((await control.store.central.query('SELECT operational_roles FROM xenia_control.pms_installations WHERE client_id=$1',[i.clientId])).rows[0].operational_roles,roles);
 assert.deepEqual(XENIA_OPERATIONAL_PROPERTY_ROLES.filter(role=>roles.includes(role)).sort(),[...roles].sort());
});
