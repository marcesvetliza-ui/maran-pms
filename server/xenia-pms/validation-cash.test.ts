import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
// @ts-expect-error The fixture owns a Unix-socket-only disposable cluster.
import {createDisposableXeniaPostgres} from '../../script/xenia-control-postgres.mjs';
// @ts-expect-error SQL export never opens a database.
import {exportXeniaPmsSchema} from '../../script/xenia-pms-schema.mjs';
import {readControlConfig} from '../xenia-control/config';
import {setupControl} from '../xenia-control/setup';
import {createControlApp} from '../xenia-control/app';
import {readXeniaPmsConfig,type XeniaPmsConfig} from './config';
import {setupXeniaPms} from './setup';
import {assertValidationCashSchema,validationCashOperation} from './validation-cash';

let fixture:ReturnType<typeof createDisposableXeniaPostgres>,control:Awaited<ReturnType<typeof createControlApp>>,owner:any;
const tenants:Array<{pool:pg.Pool;config:XeniaPmsConfig;property:any;actor:{principalId:string;username:string;localUserId:string}}>=[];
const openingId=randomUUID(); let firstShift:any,firstClosing:any,zeroHandover:any;
before(async()=>{
  fixture=createDisposableXeniaPostgres();const cfg=readControlConfig(fixture.env);await setupControl(cfg);control=await createControlApp(cfg);
  owner=(await control.store.credentials('admin.demo'))!;
  for(const name of ['costa','sierras']) {
    const organization=await control.store.createOrganization(owner,'Validación sintética '+name);
    const property=await control.store.createProperty(owner,{organizationId:organization.id,name:'Hotel de validación '+name,slug:'validacion-'+name,modules:['lodging'],storageKind:'pms',requestId:randomUUID()});
    const sheet=await control.pms.configure(owner,property.id,'http://127.0.0.1:'+(tenants.length+5701),'custom','commercial_validation');
    await control.store.central.query('CREATE DATABASE xenia_validation_'+name);
    const url=new URL(JSON.parse(fixture.env.XENIA_PROPERTY_DATABASES).extra);url.pathname='/xenia_validation_'+name;
    const config=readXeniaPmsConfig({XENIA_PMS_MODE:'commercial_validation',XENIA_PMS_TEMPLATE:'custom',XENIA_PMS_PROPERTY_NAME:property.name,
      XENIA_PMS_OPERATIONS_ENABLED:'true',DATABASE_URL:url.toString(),SESSION_SECRET:randomBytes(40).toString('hex'),NODE_ENV:'test',
      XENIA_PMS_ORIGIN:sheet.origin,XENIA_CONTROL_ORIGIN:cfg.origin,XENIA_PMS_PROPERTY_ID:property.id,XENIA_PMS_CLIENT_ID:sheet.clientId,XENIA_PMS_CLIENT_SECRET:sheet.clientSecret})!;
    await setupXeniaPms(config,exportXeniaPmsSchema());
    tenants.push({pool:new pg.Pool({connectionString:config.databaseUrl}),config,property,actor:{principalId:randomUUID(),username:'recepcion.'+name,localUserId:randomUUID()}});
  }
},{timeout:60000});
after(async()=>{for(const tenant of tenants)await tenant.pool.end();if(control)await control.close();if(fixture)fixture.close();});

test('validation has its own pinned identity, clean catalogs and financial schema, with no automatic QA fixtures',async()=>{
  for(const {pool,config,property,actor} of tenants) {
    await assertValidationCashSchema(pool);
    for(const table of ['rooms','room_types','guests','reservations','rate_plans','system_users','cash_register_configs','charge_types','cash_shifts','cash_movements'])
      assert.equal((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count,'0');
    await assert.rejects(()=>validationCashOperation(pool,'open',{operationId:randomUUID(),area:'reception',openingFund:'10000',turnoTipo:'mañana'},actor),/Configurá primero/);
    await assert.rejects(()=>setupXeniaPms({...config,mode:'qa'},exportXeniaPmsSchema()),/modo/);
    await assert.rejects(()=>setupXeniaPms({...config,mode:'commercial_setup',operationsEnabled:false},exportXeniaPmsSchema()),/modo/);
    await assert.rejects(()=>control.pms.configure(owner,property.id,config.origin,'custom','commercial_setup'),/no se cambia/);
    await pool.query("INSERT INTO cash_register_configs(area,area_label,shifts_per_day) VALUES('reception',$1,3)",['Caja propia '+property.name]);
  }
  assert.notEqual(tenants[0].config.clientId,tenants[1].config.clientId);
  const {PmsBroker}=await import('../xenia-control/pms');const {ControlStore}=await import('../xenia-control/store');
  const production=new ControlStore({...control.store.config,production:true});
  try{await assert.rejects(()=>new PmsBroker(production).configure(owner,tenants[0].property.id,'https://hotel-real.xeniapms.com','custom','commercial_validation'),/pruebas/);}finally{await production.close();}
});

test('opening fund and shift roll back together, and concurrent identical retries record the fund once',async()=>{
  const {pool,actor}=tenants[0];const body={operationId:openingId,area:'reception',openingFund:'10000.00',turnoTipo:'mañana',openedBy:'identidad-no-autorizada'};
  await pool.query(`CREATE FUNCTION xenia_pms.fail_initial_fund() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'synthetic fund failure';END$$;
    CREATE TRIGGER fail_initial_fund BEFORE INSERT ON cash_movements FOR EACH ROW EXECUTE FUNCTION xenia_pms.fail_initial_fund()`);
  await assert.rejects(()=>validationCashOperation(pool,'open',body,actor));
  for(const table of ['cash_shifts','cash_movements','audit_logs','xenia_pms.validation_cash_requests'])assert.equal((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count,'0');
  await pool.query('DROP TRIGGER fail_initial_fund ON cash_movements;DROP FUNCTION xenia_pms.fail_initial_fund()');
  const attempts=await Promise.all(Array.from({length:4},()=>validationCashOperation(pool,'open',body,actor)));
  assert.equal(attempts.filter(r=>!r.replayed).length,1);firstShift=attempts[0].response;
  assert.equal(firstShift.openedBy,actor.username);
  for(const table of ['cash_shifts','cash_movements','audit_logs','xenia_pms.validation_cash_requests'])assert.equal((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count,'1');
  await assert.rejects(()=>validationCashOperation(pool,'open',{...body,openingFund:'20000'},actor),/otros datos/);
  assert.equal((await validationCashOperation(pool,'open',{...body,openingFund:'10000'},actor)).replayed,true);
  await assert.rejects(()=>validationCashOperation(pool,'open',{...body,operationId:randomUUID()},actor),/Ya hay un turno/);
});

test('closing records expected, counted and shortage separately; carries counted cash once to the next shift',async()=>{
  const {pool,actor}=tenants[0];
  // Synthetic receipts isolate reconciliation arithmetic; the browser case records real PMS payments.
  await pool.query(`INSERT INTO cash_movements(shift_id,area,source_type,payment_method,amount,movement_type)
    VALUES($1,'reception','synthetic_receipt','cash','50000','income'),($1,'reception','synthetic_receipt','efectivo','1000','income'),
      ($1,'reception','synthetic_receipt','transfer','2000','income')`,[firstShift.id]);
  const body={operationId:randomUUID(),efectivoContado:60000,closedBy:'otro-operador'};
  const attempts=await Promise.all(Array.from({length:3},()=>validationCashOperation(pool,'close',body,actor,firstShift.id)));
  assert.equal(attempts.filter(r=>!r.replayed).length,1);firstClosing=attempts[0].response;
  assert.deepEqual(firstClosing.reconciliation,{expectedCash:'61000.00',countedCash:'60000.00',difference:'-1000.00'});
  assert.equal(firstClosing.summary.totalCash,'61000.00');assert.equal(firstClosing.shift.closedBy,actor.username);
  assert.equal(firstClosing.summary.totalTransfer,'2000.00');assert.equal(firstClosing.summary.totalGeneral,'63000.00');
  assert.equal(firstClosing.turnoNuevo.turnoTipo,'tarde');assert.equal(firstClosing.turnoNuevo.openedBy,null);
  const carried=(await pool.query('SELECT amount FROM cash_movements WHERE shift_id=$1',[firstClosing.turnoNuevo.id])).rows;
  assert.deepEqual(carried,[{amount:'60000.00'}]);
  assert.equal((await pool.query('SELECT count(*) FROM cash_closing_summaries')).rows[0].count,'1');
  assert.equal((await pool.query('SELECT count(*) FROM cash_shifts')).rows[0].count,'2');
  await assert.rejects(()=>validationCashOperation(pool,'close',{...body,efectivoContado:61000},actor,firstShift.id),/otros datos/);
});

test('zero counted remains zero and preserves the shortage; another cashier must take the next shift first',async()=>{
  const {pool,actor}=tenants[0],shift=firstClosing.turnoNuevo;
  const body={operationId:randomUUID(),efectivoContado:0};
  await assert.rejects(()=>validationCashOperation(pool,'close',body,actor,shift.id),/Tomá primero/);
  // Fixture hands over the synthetic shift; actual take/identity checks run in Chromium.
  await pool.query('UPDATE cash_shifts SET opened_by=$2,auto_creado=false WHERE id=$1',[shift.id,actor.username]);
  const result=(await validationCashOperation(pool,'close',body,actor,shift.id)).response;
  zeroHandover=result.turnoNuevo;
  assert.deepEqual(result.reconciliation,{expectedCash:'60000.00',countedCash:'0.00',difference:'-60000.00'});
  assert.equal((await pool.query('SELECT count(*) FROM cash_movements WHERE shift_id=$1',[result.turnoNuevo.id])).rows[0].count,'0');
});

test('counted decimal sums reconcile in cents and equivalent retry amounts keep the same operation',async()=>{
  const {pool,actor}=tenants[0];
  await pool.query('UPDATE cash_shifts SET opened_by=$2,auto_creado=false WHERE id=$1',[zeroHandover.id,actor.username]);
  const operationId=randomUUID();
  const result=(await validationCashOperation(pool,'close',{operationId,efectivoContado:0.1+0.2},actor,zeroHandover.id)).response;
  assert.deepEqual(result.reconciliation,{expectedCash:'0.00',countedCash:'0.30',difference:'0.30'});
  assert.equal((await validationCashOperation(pool,'close',{operationId,efectivoContado:0.3},actor,zeroHandover.id)).replayed,true);
  assert.equal((await pool.query('SELECT amount FROM cash_movements WHERE shift_id=$1',[result.turnoNuevo.id])).rows[0].amount,'0.30');
});

test('other establishments, invalid money and unapproved fields cannot reuse or change a closure',async()=>{
  const a=tenants[0],b=tenants[1];
  await assert.rejects(()=>validationCashOperation(b.pool,'close',{operationId:randomUUID(),efectivoContado:0},b.actor,firstShift.id),/no encontrado/);
  const opened=await validationCashOperation(b.pool,'open',{operationId:openingId,area:'reception',openingFund:'20000',turnoTipo:'mañana'},b.actor);
  assert.equal(opened.replayed,false);assert.notEqual(opened.response.id,firstShift.id);
  for(const efectivoContado of [-1,0.001,Infinity])await assert.rejects(()=>validationCashOperation(b.pool,'close',{operationId:randomUUID(),efectivoContado},b.actor,opened.response.id));
  await assert.rejects(()=>validationCashOperation(b.pool,'close',{operationId:randomUUID(),efectivoContado:20000,invoiceRef:'not-allowed'},b.actor,opened.response.id));
  await assert.rejects(()=>validationCashOperation(b.pool,'close',{operationId:randomUUID(),efectivoContado:20000},a.actor,opened.response.id),/Tomá primero/);
  const result=await validationCashOperation(b.pool,'close',{operationId:randomUUID(),efectivoContado:21000.25},b.actor,opened.response.id);
  assert.deepEqual(result.response.reconciliation,{expectedCash:'20000.00',countedCash:'21000.25',difference:'1000.25'});
  const row=(await b.pool.query("SELECT count(*) FROM xenia_pms.validation_cash_requests WHERE kind='close'")).rows[0];assert.equal(row.count,'1');
});

test('upgrading a version-two panel adds validation without rotating old QA links or changing accounts',async()=>{
  const legacy=createDisposableXeniaPostgres();let old:Awaited<ReturnType<typeof createControlApp>>|undefined;
  try {
    const cfg=readControlConfig(legacy.env);await setupControl(cfg);old=await createControlApp(cfg);
    const actor=(await old.store.credentials('admin.demo'))!,hotel=(await old.store.properties(actor))[0];
    const link=await old.pms.configure(actor,hotel.id,'http://127.0.0.1:5780');
    const accounts=(await old.store.central.query('SELECT * FROM xenia_control.principals ORDER BY id')).rows;
    const binding=(await old.store.central.query('SELECT * FROM xenia_control.pms_installations')).rows;
    // Reconstruct v2, including removal of tables introduced by subsequent migrations.
    await old.store.central.query(`DELETE FROM xenia_control.customer_schema_migrations WHERE version>=3;
      ALTER TABLE xenia_control.pms_installations DROP COLUMN operational_roles;
      ALTER TABLE xenia_control.memberships DROP CONSTRAINT memberships_role_check;
      ALTER TABLE xenia_control.memberships ADD CONSTRAINT memberships_role_check CHECK(role IN ('reception','manager','viewer'));
      ALTER TABLE xenia_control.principals DROP CONSTRAINT principals_totp_state,
        DROP COLUMN totp_enabled, DROP COLUMN totp_secret_encrypted, DROP COLUMN totp_backup_hashes,
        DROP COLUMN totp_last_step, DROP COLUMN totp_failed_attempts, DROP COLUMN totp_locked_until;
      DROP TABLE xenia_control.operations_signals;
      DROP TABLE xenia_control.supervision_signals;
      DROP TABLE xenia_control.pms_recovery_points;
      ALTER TABLE xenia_control.pms_installations DROP COLUMN active_runtime_id;
      ALTER TABLE xenia_control.pms_installations DROP CONSTRAINT pms_installations_mode_check;
      ALTER TABLE xenia_control.pms_installations ADD CONSTRAINT pms_installations_mode_check CHECK(mode IN ('qa','commercial_setup'))`);
    await old.store.initializeCentral();
    assert.deepEqual((await old.store.central.query('SELECT * FROM xenia_control.principals ORDER BY id')).rows,accounts);
    assert.deepEqual((await old.store.central.query('SELECT * FROM xenia_control.pms_installations')).rows,binding);
    assert.equal((await old.pms.authenticate(link.clientId,link.clientSecret)).mode,'qa');
    assert.deepEqual((await old.store.central.query('SELECT version FROM xenia_control.customer_schema_migrations ORDER BY version')).rows.map(r=>r.version),[1,2,3,4,5,6,7,8]);
  } finally {if(old)await old.close();legacy.close();}
});

test('startup and explicit setup refuse a changed cash validation schema without rewriting its records',async()=>{
  const {pool,config}=tenants[1];const before=(await pool.query('SELECT * FROM cash_closing_summaries ORDER BY id')).rows;
  await pool.query("UPDATE xenia_pms.validation_schema SET digest='not-the-approved-schema' WHERE version=1");
  await assert.rejects(()=>assertValidationCashSchema(pool),/Falta preparar/);
  await assert.rejects(()=>setupXeniaPms(config,exportXeniaPmsSchema()),/migración explícita/);
  assert.deepEqual((await pool.query('SELECT * FROM cash_closing_summaries ORDER BY id')).rows,before);
});
