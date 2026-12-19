import {PROPERTY_ROLE_SCHEMA_DIGEST} from '../xenia-control/property-role-schema';
import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
// @ts-expect-error This helper owns its new Unix-socket-only PostgreSQL cluster.
import { createDisposableXeniaPostgres } from '../../script/xenia-control-postgres.mjs';
// @ts-expect-error SQL export never connects to a database.
import { exportXeniaPmsSchema } from '../../script/xenia-pms-schema.mjs';
import { readControlConfig } from '../xenia-control/config';
import { setupControl } from '../xenia-control/setup';
import { createControlApp } from '../xenia-control/app';
import { CUSTOMER_SCHEMA_DIGEST, PREPARATION_SCHEMA_DIGEST, VALIDATION_SCHEMA_DIGEST, RECOVERY_CONTROL_DIGEST, SUPERVISION_SCHEMA_DIGEST, OPERATIONS_SCHEMA_DIGEST, TWO_FACTOR_SCHEMA_DIGEST } from '../xenia-control/customer-schema';
import { pkceChallenge } from '../xenia-control/pms';
import { readXeniaPmsConfig, type XeniaPmsConfig } from './config';
import { setupXeniaPms } from './setup';
import { assertXeniaPmsBinding } from './binding';
import express from 'express';
import { registerReceptionPreparation, validateCommercialCatalog, RECEPTION_PREPARATION_PATH } from './preparation';
import { XENIA_RECEPTION_PREPARATION_RESOURCES } from '../../shared/xeniaPms';

let fixture: ReturnType<typeof createDisposableXeniaPostgres>;
let control: Awaited<ReturnType<typeof createControlApp>>, actor: any, schema: string;
const tenants: Array<{organization: any; property: any; installation: any; administrator: any; config: XeniaPmsConfig; databaseId?: string}> = [];
const revision = 'a'.repeat(40);
async function database(name: string) {
  assert.match(name, /^xenia_[a-z_]+$/);
  await control.store.central.query(`CREATE DATABASE ${name}`);
  const url = new URL(JSON.parse(fixture.env.XENIA_PROPERTY_DATABASES).extra); url.pathname = '/' + name; return url.toString();
}
const environment = (config: XeniaPmsConfig): NodeJS.ProcessEnv => ({XENIA_PMS_MODE: config.mode, DATABASE_URL: config.databaseUrl,
  SESSION_SECRET: config.sessionSecret, XENIA_PMS_ORIGIN: config.origin, XENIA_CONTROL_ORIGIN: config.controlOrigin,
  XENIA_PMS_PROPERTY_ID: config.propertyId, XENIA_PMS_CLIENT_ID: config.clientId, XENIA_PMS_CLIENT_SECRET: config.clientSecret,
  XENIA_PMS_TEMPLATE: config.template, XENIA_PMS_PROPERTY_NAME: config.propertyName, XENIA_PMS_OPERATIONS_ENABLED: 'false', NODE_ENV: 'test'});
const ready = (tenant: typeof tenants[number]) => ({databaseId: tenant.databaseId!, propertyId: tenant.property.id,
  template: 'custom' as const, mode: 'commercial_setup' as const, revision, operationsEnabled: false});

before(async () => {
  fixture = createDisposableXeniaPostgres(); const config = readControlConfig(fixture.env);
  await setupControl(config); control = await createControlApp(config); actor = (await control.store.credentials('admin.demo'))!;
  schema = exportXeniaPmsSchema();
  for (const [index, name] of ['Costa','Sierras'].entries()) {
    const organization = await control.store.createOrganization(actor, 'Cliente sintético ' + name);
    const property = await control.store.createProperty(actor, {organizationId: organization.id, name: 'Hotel ' + name,
      slug: 'hotel-' + name.toLowerCase(), modules: ['lodging'], storageKind: 'pms', requestId: randomUUID()});
    const installation = await control.pms.configure(actor, property.id, `http://127.0.0.1:${5401+index}`, 'custom', 'commercial_setup');
    const account = await control.customers.createAdministrator(actor, organization.id, {requestId: randomUUID(), username: 'admin.' + name.toLowerCase(),
      name: 'Administración ' + name, password: 'Clave sintética descartable 2026'});
    const administrator = (await control.store.principal(account.id))!;
    const base = {mode: 'commercial_setup' as const, databaseUrl: await database('xenia_commercial_' + name.toLowerCase()), sessionSecret: randomBytes(40).toString('hex'),
      origin: installation.origin, controlOrigin: config.origin, propertyId: property.id, clientId: installation.clientId,
      clientSecret: installation.clientSecret, template: 'custom' as const, propertyName: property.name, operationsEnabled: false, production: false};
    tenants.push({organization, property, installation, administrator, config: readXeniaPmsConfig(environment(base))!});
  }
}, {timeout: 60000});
after(async () => { if (control) await control.close(); if (fixture) fixture.close(); });

test('commercial preparation requires a separate custom identity and rejects operations and provider credentials', () => {
  const env = environment(tenants[0].config);
  for (const patch of [{XENIA_PMS_TEMPLATE: 'aurora'}, {XENIA_PMS_OPERATIONS_ENABLED: 'true'}, {XENIA_PMS_MODE: 'production'},
    {OPENAI_API_KEY: 'synthetic-provider-key'}, {RESEND_API_KEY: 'synthetic-provider-key'}])
    assert.throws(() => readXeniaPmsConfig({...env,...patch}));
  const parsed = readXeniaPmsConfig(env)!; assert.equal(parsed.mode, 'commercial_setup'); assert.equal(parsed.operationsEnabled, false);
});

test('two independent customers get clean databases with no copied business records or demonstration cash', async () => {
  for (const tenant of tenants) {
    assert.equal((await setupXeniaPms(tenant.config, schema)).alreadyInitialized, false);
    const pool = new pg.Pool({connectionString: tenant.config.databaseUrl});
    try {
      for (const table of ['rooms','room_types','guests','reservations','rate_plans','system_users','charge_types','cash_register_configs','charges','payments'])
        assert.equal((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count, '0');
      const binding = (await pool.query('SELECT * FROM xenia_pms.installation')).rows[0];
      tenant.databaseId = binding.database_instance_id; assert.equal(binding.mode, 'commercial_setup');
      assert.equal(binding.property_id, tenant.property.id); assert.equal(binding.client_id, tenant.installation.clientId);
      const settings = Object.fromEntries((await pool.query('SELECT key,value FROM system_settings')).rows.map(row=>[row.key,row.value]));
      assert.equal(settings.hotel_name, tenant.property.name); assert.equal(settings.hotel_email, '');
      assert.equal(settings.hotel_address, ''); assert.equal(settings.xenia_qa_mode, 'false');
      assert.equal((await pool.query("SELECT count(*) FROM role_permissions WHERE resource_key LIKE '%cash%' OR resource_key='api:xenia-qa:operate-stay'")).rows[0].count, '0');
      assert.equal((await setupXeniaPms(tenant.config, schema)).alreadyInitialized, true);
      assert.equal((await pool.query('SELECT database_instance_id FROM xenia_pms.installation')).rows[0].database_instance_id, tenant.databaseId);
      await assert.rejects(() => assertXeniaPmsBinding(pool, {...tenant.config, mode: 'qa'}), /modo/);
      await assert.rejects(() => assertXeniaPmsBinding(pool, {...tenant.config, ...{propertyId: tenants[1].property.id, clientId: tenants[1].installation.clientId}, mode: 'qa'}), /identidad/);
    } finally { await pool.end(); }
  }
  assert.notEqual(tenants[0].databaseId, tenants[1].databaseId);
  await assert.rejects(() => setupXeniaPms({...tenants[0].config, databaseUrl: tenants[1].config.databaseUrl}, schema), /identidad/);
});

test('authenticated readiness pins mode, database and hotel and refuses a database already claimed by another customer', async () => {
  for (const tenant of tenants) {
    const authenticated = await control.pms.authenticate(tenant.installation.clientId, tenant.installation.clientSecret);
    await assert.rejects(() => control.pms.ready(authenticated.clientId, authenticated.credentialVersion, {...ready(tenant),mode: 'qa'}), /confirmación/);
    await assert.rejects(() => control.pms.ready(authenticated.clientId, authenticated.credentialVersion, {...ready(tenant),operationsEnabled: true}), /confirmación/);
  }
  const [first,second]=tenants, a=await control.pms.authenticate(first.installation.clientId,first.installation.clientSecret), b=await control.pms.authenticate(second.installation.clientId,second.installation.clientSecret);
  await control.pms.ready(a.clientId,a.credentialVersion,ready(first));
  await assert.rejects(() => control.pms.ready(b.clientId,b.credentialVersion,{...ready(second),databaseId: first.databaseId!}), /otra instalación/);
  assert.equal((await control.store.catalogProperty(actor,second.property.id)).status,'provisioning');
  await control.pms.ready(b.clientId,b.credentialVersion,ready(second));
  assert.equal((await control.store.catalogProperty(actor,second.property.id)).status,'active');
  for(const tenant of tenants) await assert.rejects(()=>control.pms.configure(actor,tenant.property.id,tenant.config.origin,'custom','qa'),/no se cambia/);
});

test('reception configuration stays in its own database and explicit upgrades preserve values and revoked grants', async () => {
  const pools: pg.Pool[] = [], servers: ReturnType<express.Express['listen']>[] = [];
  try {
    for (const [index,tenant] of tenants.entries()) {
      const pool = new pg.Pool({connectionString:tenant.config.databaseUrl}); pools.push(pool);
      // Simulate the previous preparation revision, then perform its explicit additive upgrade.
      await pool.query("DELETE FROM resource_permission_seeds WHERE resource_key='xenia-commercial:reception-preparation:v1'");
      await pool.query('DELETE FROM role_permissions WHERE resource_key=ANY($1::text[])', [XENIA_RECEPTION_PREPARATION_RESOURCES]);
      await setupXeniaPms(tenant.config,schema);
      assert.equal((await pool.query("SELECT count(*) FROM role_permissions WHERE role='admin' AND resource_key=ANY($1::text[])", [XENIA_RECEPTION_PREPARATION_RESOURCES])).rows[0].count,'2');
      assert.equal((await pool.query("SELECT count(*) FROM role_permissions WHERE role<>'admin' AND resource_key=ANY($1::text[])", [XENIA_RECEPTION_PREPARATION_RESOURCES])).rows[0].count,'0');
      // The handler is exercised here for persistence; real SSO/origin/permission checks run in the compiled browser test.
      const app=express(); app.use(express.json());
      app.use((req,res,next)=> { try {if(req.method==='PATCH')validateCommercialCatalog(req);next();} catch {res.status(400).end();} });
      registerReceptionPreparation(app,pool);
      const server=app.listen(0,'127.0.0.1');servers.push(server);await new Promise<void>(resolve=>server.once('listening',resolve));
      const url=`http://127.0.0.1:${(server.address() as {port:number}).port}${RECEPTION_PREPARATION_PATH}`;
      assert.equal(await (await fetch(url)).json(),null);
      const data={areaLabel:'Recepción propia '+index,shiftsPerDay:index+1};
      const response=await fetch(url,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
      assert.equal(response.status,200);assert.deepEqual(await response.json(),data);
      const bad=await fetch(url,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,shiftId:'no-movimientos'})});
      assert.equal(bad.status,400);
      await pool.query("DELETE FROM role_permissions WHERE role='admin' AND resource_key=$1",[XENIA_RECEPTION_PREPARATION_RESOURCES[1]]);
      await setupXeniaPms(tenant.config,schema);
      assert.equal((await pool.query("SELECT count(*) FROM role_permissions WHERE role='admin' AND resource_key=$1",[XENIA_RECEPTION_PREPARATION_RESOURCES[1]])).rows[0].count,'0');
      assert.deepEqual(await (await fetch(url)).json(),data);
      assert.equal((await pool.query('SELECT count(*) FROM cash_register_configs')).rows[0].count,'1');
      for (const table of ['cash_shifts','cash_movements','charges','payments'])
        assert.equal((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count,'0');
    }
    assert.equal((await pools[0].query('SELECT area_label FROM cash_register_configs')).rows[0].area_label,'Recepción propia 0');
    assert.equal((await pools[1].query('SELECT area_label FROM cash_register_configs')).rows[0].area_label,'Recepción propia 1');
  } finally {
    for (const server of servers) await new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();});
    for (const pool of pools) await pool.end();
  }
});

test('customer administrators only enter their own preparation and revocation closes existing leases', async () => {
  const [first,second]=tenants;
  const identity = await control.pms.identity(control.store.central,first.administrator.id,first.installation.clientId);
  assert.equal(identity.role,'customer_admin');
  await assert.rejects(()=>control.pms.identity(control.store.central,first.administrator.id,second.installation.clientId));
  assert.deepEqual((await control.pms.links(first.administrator)).map(row=>row.propertyId),[first.property.id]);
  const verifier=randomBytes(32).toString('base64url'), grant=await control.pms.grant(first.administrator,first.installation.clientId,pkceChallenge(verifier));
  const lease=await control.pms.exchange(first.installation.clientId,grant.code,verifier);
  assert.equal((await control.pms.introspect(first.installation.clientId,lease.leaseToken)).identity.propertyId,first.property.id);
  const server=control.app.listen(0,'127.0.0.1'); await new Promise<void>(resolve=>server.once('listening',resolve));
  try {
    const port=(server.address() as {port:number}).port;
    for(const [headers,status] of [[{},403],[{'X-Xenia-PMS-Mode':'qa','X-Xenia-PMS-Revision':revision},403],
      [{'X-Xenia-PMS-Mode':'commercial_setup','X-Xenia-PMS-Revision':'b'.repeat(40)},403],
      [{'X-Xenia-PMS-Mode':'commercial_setup','X-Xenia-PMS-Revision':revision},200]] as const) {
      const response=await fetch(`http://127.0.0.1:${port}/api/pms/introspect`,{method:'POST',headers:{
        'Content-Type':'application/json',Authorization:'Basic '+Buffer.from(first.installation.clientId+':'+first.installation.clientSecret).toString('base64'),...headers},
        body:JSON.stringify({leaseToken:lease.leaseToken})});
      assert.equal(response.status,status);await response.json();
    }
  } finally {await new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();});}
  await control.customers.revokeAdministrator(actor,first.organization.id,first.administrator.id);
  await assert.rejects(()=>control.pms.introspect(first.installation.clientId,lease.leaseToken));
  assert.equal((await control.pms.identity(control.store.central,second.administrator.id,second.installation.clientId)).propertyId,second.property.id);
});

test('commercial preparation reserves panel and mail origins and cannot convert a registered custom QA connection', async () => {
  const {ControlStore} = await import('../xenia-control/store'); const {PmsBroker} = await import('../xenia-control/pms');
  const store=new ControlStore({...control.store.config,production:true}), broker=new PmsBroker(store);
  try {
    const property=await control.store.createProperty(actor,{organizationId:tenants[1].organization.id,name:'Otro hotel sintético',slug:'otra-preparacion',modules:['lodging'],storageKind:'pms',requestId:randomUUID()});
    for(const origin of ['https://app.xeniapms.com','https://demo.xeniapms.com','https://avisos.xeniapms.com','https://mail.xeniapms.com',
      'https://otra-preparacion.qa.xeniapms.com','https://otro.example.test'])
      await assert.rejects(()=>broker.configure(actor,property.id,origin,'custom','commercial_setup'),/subdominio/);
    const qa=await broker.configure(actor,property.id,'https://otra-preparacion.qa.xeniapms.com','custom','qa');
    await assert.rejects(()=>broker.configure(actor,property.id,'https://otra-preparacion.xeniapms.com','custom','commercial_setup'),/no se cambia/);
    assert.equal((await broker.authenticate(qa.clientId,qa.clientSecret)).mode,'qa');
    const fresh=await control.store.createProperty(actor,{organizationId:tenants[1].organization.id,name:'Nueva base sintética',slug:'base-comercial',modules:['lodging'],storageKind:'pms',requestId:randomUUID()});
    const configured=await broker.configure(actor,fresh.id,'https://base-comercial.xeniapms.com','custom','commercial_setup');
    assert.equal(configured.mode,'commercial_setup');
  } finally {await store.close();}
});

test('QA cannot be converted by changing variables, and an explicit upgrade preserves the old QA identity', async () => {
  const original = (await control.store.properties(actor)).find(row=>row.slug==='aurora-demo')!;
  const sheet=await control.pms.configure(actor,original.id,'http://127.0.0.1:5498','aurora');
  const config={...tenants[0].config,mode:'qa' as const,databaseUrl:await database('xenia_legacy_qa'),template:'aurora' as const,
    propertyId: original.id,clientId:sheet.clientId,clientSecret:sheet.clientSecret,propertyName:'Hotel Aurora'};
  await setupXeniaPms(config,schema);
  const pool=new pg.Pool({connectionString:config.databaseUrl});
  try {
    const prior=(await pool.query('SELECT database_instance_id FROM xenia_pms.installation')).rows[0].database_instance_id;
    await pool.query('ALTER TABLE xenia_pms.installation DROP COLUMN mode');
    await assertXeniaPmsBinding(pool,config);
    await assert.rejects(()=>setupXeniaPms({...config,mode:'commercial_setup',template:'custom'},schema),/modo/);
    await setupXeniaPms(config,schema);
    const after=(await pool.query('SELECT mode,database_instance_id FROM xenia_pms.installation')).rows[0];
    assert.equal(after.mode,'qa');assert.equal(after.database_instance_id,prior);
    assert.equal((await pool.query('SELECT count(*) FROM reservations')).rows[0].count,'1');
  } finally {await pool.end();}
  const versions=(await control.store.central.query('SELECT version,digest FROM xenia_control.customer_schema_migrations ORDER BY version')).rows;
  assert.deepEqual(versions,[{version:1,digest:CUSTOMER_SCHEMA_DIGEST},{version:2,digest:PREPARATION_SCHEMA_DIGEST},{version:3,digest:VALIDATION_SCHEMA_DIGEST},{version:4,digest:RECOVERY_CONTROL_DIGEST},{version:5,digest:SUPERVISION_SCHEMA_DIGEST},{version:6,digest:OPERATIONS_SCHEMA_DIGEST},{version:7,digest:TWO_FACTOR_SCHEMA_DIGEST},{version:8,digest:PROPERTY_ROLE_SCHEMA_DIGEST}]);
});
