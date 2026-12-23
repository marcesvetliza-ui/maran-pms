import pg from 'pg';
import { randomBytes, randomUUID } from 'node:crypto';
import { setupXeniaPms } from '../xenia-pms/setup';
import { prepareExecutive, type Context } from './base';
import { requireFixture } from './capture-schema';
import { populate } from './volume.fixture';
import { projections } from './d1-adapter';
import { historicalDdl, type Historical, type RemoteSource } from './d4-runtime';
import type { Scope } from './d1-contract';
import type { Receipt } from './d4-watchdog';
import { checkInventory, mayStart } from './d4-authority';

export type PreparedHotel={rooms:number;scope:Scope;source:RemoteSource;store:Historical;calc:Historical};
const suffixes:Record<number,string>={66:'a',150:'b',300:'c'};
export function checkPreparerUrl(url:string,kind:'source'|'history',transport:Historical['transport'],rooms:number,
  receipt?:Receipt) {
  const suffix=suffixes[rooms];
  if(!suffix)throw Error('unsupported_profile');
  const u=new URL(url);
  if(transport==='fixture') {
    if(process.env.RAILWAY_PROJECT_ID)throw Error('fixture_on_railway');
    requireFixture(url);
  } else {
    if(transport!=='railway-private' || !receipt)throw Error('receipt_required');
    checkInventory(receipt.inventory,receipt.preexisting);
    if(process.env.RAILWAY_PROJECT_ID!==receipt.inventory.project.id ||
      !mayStart('load',Date.now(),receipt.firstBillableAt))throw Error('preparer_lease');
    const host=kind==='source'?'pms-postgres-synthetic.railway.internal':'executive-postgres-historical.railway.internal';
    if(u.protocol!=='postgresql:' || u.hostname!==host || u.port!=='5432' ||
      u.username!=='lab_preparer' || !u.password || u.search || u.hash)throw Error('private_preparer_required');
  }
  if(u.pathname!=='/xenia_hotel_'+suffix)throw Error('profile_database');
  return u;
}

/** Single-use on empty, owned synthetic databases. No ALTER of an existing
 * installation and no retry that silently replaces previously seeded data. */
export async function provisionProfile(options:{rooms:number;sourceUrl:string;historyUrl:string;schema:string;
  transport:Historical['transport'];receipt?:Receipt}):Promise<PreparedHotel> {
  const {rooms,transport,receipt}=options,suffix=suffixes[rooms];
  checkPreparerUrl(options.sourceUrl,'source',transport,rooms,receipt);
  checkPreparerUrl(options.historyUrl,'history',transport,rooms,receipt);
  const db=new pg.Pool({connectionString:options.sourceUrl,max:2,connectionTimeoutMillis:3000});
  const history=new pg.Pool({connectionString:options.historyUrl,max:1,connectionTimeoutMillis:3000});
  let pin:pg.PoolClient|undefined;
  try {
    pin=await db.connect();
    if(!(await pin.query('SELECT pg_try_advisory_lock(206,1) ok')).rows[0].ok)throw Error('bootstrap_busy');
    for(const p of [db,history]) {
      const existing=await p.query(`SELECT 1 FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema')
        AND schemaname NOT LIKE 'pg_toast%' LIMIT 1`);
      if(existing.rowCount)throw Error('bootstrap_requires_empty_database');
    }
    const systemIds=await Promise.all([db,history].map(async p=>
      (await p.query('SELECT system_identifier::text id FROM pg_control_system()')).rows[0].id));
    if(systemIds[0]===systemIds[1])throw Error('independent_clusters_required');
    for(const p of [db,history])await p.query('REVOKE CONNECT,TEMP ON DATABASE xenia_hotel_'+suffix+' FROM PUBLIC');
    const scope:Scope={customer:randomUUID(),property:randomUUID(),installation:randomUUID(),
      dataset:randomUUID(),generation:randomUUID(),environment:'synthetic'};
    const secret=()=>randomBytes(24).toString('hex');
    const config={template:'custom' as const,propertyName:'Executive SYNTHETIC '+rooms,operationsEnabled:true,
      production:false,databaseUrl:options.sourceUrl,sessionSecret:secret(),clientSecret:secret(),
      origin:'http://127.0.0.1:5191',controlOrigin:'http://127.0.0.1:4186',propertyId:scope.property,clientId:scope.installation};
    await setupXeniaPms(config,options.schema);
    const origin=(await db.query(`SELECT oid::text,(SELECT runtime_id FROM xenia_pms.recovery_state) runtime
      FROM pg_database WHERE datname=current_database()`)).rows[0] as {oid:string;runtime:string};
    const context:Omit<Context,'authorizeInstance'>={hotel:{kind:'xenia',config:{...config,databaseUrl:'',sessionSecret:'',clientSecret:''}},
      dataset:scope.dataset,environment:'synthetic'};
    await prepareExecutive(db,{...context,authorizeInstance:async x=>x.oid===origin.oid && x.runtime===origin.runtime});
    const advance=await populate(db,rooms,12);await advance(0);
    await db.query(`INSERT INTO guests(id,first_name,last_name) VALUES('qa','Test','Synthetic');
      UPDATE cash_movements SET shift_id='test-shift',area='recepcion' WHERE amount<=731;
      UPDATE room_types SET name='Hotel ${rooms} '||code WHERE id='t1';
      UPDATE reservations SET room_history=jsonb_build_array(jsonb_build_object('roomId','lab2','roomTypeId','t2',
        'from',check_in_date,'to',check_in_date+1)) WHERE room_id='lab1' AND nights>1;
      INSERT INTO group_charges(id,group_id,description,amount,date) VALUES('sample','g','Synthetic',${rooms},'2027-03-01');
      UPDATE executive_control SET enabled=true;
      CREATE TABLE public.executive_capture_access(principal name PRIMARY KEY,allowed boolean NOT NULL DEFAULT false,origin oid NOT NULL);
      REVOKE ALL ON public.executive_capture_access FROM PUBLIC;
      CREATE TRIGGER xenia_write_fence BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON executive_capture_access
        FOR EACH STATEMENT EXECUTE FUNCTION xenia_pms.require_writable()`);
    if(Number((await db.query('SELECT count(*) FROM rooms WHERE is_active AND NOT is_virtual')).rows[0].count)!==rooms)
      throw Error('synthetic_inventory_size');
    const reader='lab_read_'+suffix,store='lab_store_'+suffix,calc='lab_calc_'+suffix;
    const passwords=[secret(),secret(),secret()];
    await db.query(`CREATE ROLE ${reader} LOGIN PASSWORD '${passwords[0]}' CONNECTION LIMIT 1;
      GRANT CONNECT ON DATABASE xenia_hotel_${suffix} TO ${reader};
      GRANT USAGE ON SCHEMA xenia_pms TO ${reader};
      GRANT SELECT ON xenia_pms.installation,xenia_pms.recovery_schema,xenia_pms.recovery_state,
        executive_control,executive_identity,executive_permissions,executive_capture_access TO ${reader};
      INSERT INTO executive_capture_access SELECT '${reader}',true,oid FROM pg_database WHERE datname=current_database();`+
      projections.map(x=>'GRANT SELECT ('+x.columns+') ON '+x.table+' TO '+reader+';').join('\n'));
    await history.query(historicalDdl+`CREATE ROLE ${store} LOGIN PASSWORD '${passwords[1]}' CONNECTION LIMIT 2;
      CREATE ROLE ${calc} LOGIN PASSWORD '${passwords[2]}' CONNECTION LIMIT 1;
      GRANT CONNECT ON DATABASE xenia_hotel_${suffix} TO ${store},${calc};
      GRANT TEMP ON DATABASE xenia_hotel_${suffix} TO ${calc};
      GRANT SELECT ON executive_d4_site,executive_d4_inputs TO ${store},${calc};
      GRANT SELECT,INSERT ON executive_d4_journal TO ${store};GRANT INSERT ON executive_d4_inputs TO ${store};
      GRANT SELECT,INSERT ON executive_d4_outputs TO ${calc};`);
    const expires=receipt?new Date(Date.parse(receipt.firstBillableAt)+240*60_000).toISOString():new Date(Date.now()+15*60_000).toISOString();
    await history.query(`INSERT INTO executive_d4_site(scope,target,enabled,reader,calculator,expires,max_bytes)
      SELECT $1,oid,true,$2,$3,$4,33554432 FROM pg_database WHERE datname=current_database()`,[scope,store,calc,expires]);
    const role=(value:string,username:string,password:string)=>{const u=new URL(value);u.username=username;u.password=password;return u.href;};
    return {rooms,scope,source:{url:role(options.sourceUrl,reader,passwords[0]),context,...origin,transport},
      store:{url:role(options.historyUrl,store,passwords[1]),scope,transport},
      calc:{url:role(options.historyUrl,calc,passwords[2]),scope,transport}};
  } finally {pin?.release(true);await db.end();await history.end();}
}
