import pg from 'pg';
import {randomUUID} from 'node:crypto';
import {beforeAll,afterAll,expect,it,describe,vi} from 'vitest';
vi.mock('../auth',()=>({requireAuth:vi.fn()}));
vi.mock('../permissions',()=>({hasPermission:vi.fn()}));
vi.mock('../channex/access',()=>({channexAccess:vi.fn()}));
import {otaAssignmentQueue,motorAssignmentQueue} from '../dashboardOnlineAssignments';
const url=process.env.DATABASE_URL;
const schema=`dashboard_online_${randomUUID().replaceAll('-','')}`;
const admin=url?new pg.Pool({connectionString:url}):null;
let pool:pg.Pool;
describe.skipIf(!url)('persisted online assignment queues with PostgreSQL',()=>{
  beforeAll(async()=>{
    await admin!.query(`CREATE SCHEMA ${schema}`);pool=new pg.Pool({connectionString:url,options:`-c search_path=${schema}`});
    await pool.query(`CREATE TABLE channex_connections(id text PRIMARY KEY,environment text,base_url text,created_at timestamptz DEFAULT now());
      CREATE TABLE channex_inbound_revisions(connection_id text,revision_id text,booking_id text,status text,review_code text,payload jsonb,inserted_at timestamptz,created_at timestamptz DEFAULT now());
      CREATE TABLE channex_inbound_rooms(connection_id text,booking_id text);
      CREATE TABLE guests(id text,first_name text,last_name text);
      CREATE TABLE reservations(id text,reservation_code text,external_reservation_id text,guest_id text,check_in_date date,check_out_date date,source text,status text,room_id text);
      INSERT INTO channex_connections(id,environment,base_url) VALUES('live','real','https://app.channex.io/api/v1'),('demo','demo','https://staging.channex.io/api/v1');`);
  });
  afterAll(async()=>{await pool?.end();await admin!.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await admin!.end();});
  async function revision(booking:string,options:{id?:string;connection?:string;state?:string;status?:string;at?:string;rooms?:number;arrival?:string;reason?:string}={}){
    const id=options.id||booking;
    const payload={attributes:{status:options.status||'new',ota_name:'Booking.com',ota_reservation_code:booking,customer:{name:'Synthetic',surname:booking},arrival_date:options.arrival||'2026-12-03',departure_date:'2026-12-04',rooms:Array.from({length:options.rooms||1},()=>({})),payment_guarantee:'DO NOT EXPOSE',notes:'PRIVATE'}};
    await pool.query('INSERT INTO channex_inbound_revisions(connection_id,revision_id,booking_id,status,review_code,payload,inserted_at) VALUES($1,$2,$3,$4,$5,$6,$7)',[options.connection||'live',id,booking,options.state||'review',options.reason||'MANUAL_ASSIGNMENT_REQUIRED',payload,options.at||'2026-11-30T12:00:00Z']);
  }
  it('counts the latest booking once, distinguishes room quantity, and omits cancellations, stale, linked and demo entries',async()=>{
    await revision('two-rooms',{id:'two-old',at:'2026-11-29T12:00:00Z'});await revision('two-rooms',{id:'two-current',rooms:2});
    await revision('cancelled',{id:'cancel-old'});await revision('cancelled',{id:'cancel-new',status:'cancelled',state:'pending',at:'2026-12-01T12:00:00Z'});
    await revision('linked');await pool.query("INSERT INTO channex_inbound_rooms VALUES('live','linked')");
    await revision('only-stale',{state:'stale'});await revision('demo-only',{connection:'demo'});
    await revision('invalid',{reason:'INVALID_REVISION'});
    await revision('already-external');await pool.query("INSERT INTO reservations(id,external_reservation_id) VALUES('existing','already-external')");
    const queue=await otaAssignmentQueue(pool);
    expect(queue.total).toBe(1);expect(queue.items).toHaveLength(1);expect(queue.items[0]).toMatchObject({id:'two-current',rooms:2,channel:'Booking.com'});
    expect(JSON.stringify(queue)).not.toMatch(/DO NOT EXPOSE|PRIVATE|payload|payment_guarantee/);
  });
  it('does not let a late stale delivery replace a valid current revision',async()=>{
    await revision('two-rooms',{id:'late-stale',state:'stale',at:'2026-12-02T12:00:00Z'});
    expect((await otaAssignmentQueue(pool)).items.find(i=>i.reference==='two-rooms')?.id).toBe('two-current');
  });
  it('limits the preview while counting all pending bookings and sorting the nearest stays first',async()=>{
    for(let i=0;i<12;i++)await revision(`next-${i}`,{arrival:i===11?'2026-12-01':'2026-12-05'});
    const queue=await otaAssignmentQueue(pool);expect(queue.total).toBe(13);expect(queue.items).toHaveLength(10);expect(queue.items[0].reference).toBe('next-11');
  });
  it('includes web bookings with provisional rooms until assignment is confirmed and excludes other states and sources',async()=>{
    await pool.query("INSERT INTO guests VALUES('guest','Synthetic','Web')");
    for(const [id,source,status,room] of [['web-provisional','web','pending','proposed-room'],['web-empty','web','pending',null],['web-confirmed','web','confirmed','room'],['web-cancelled','web','cancelled',null],['direct','directo','pending',null]]){
      await pool.query("INSERT INTO reservations(id,reservation_code,guest_id,check_in_date,check_out_date,source,status,room_id) VALUES($1,$1,'guest','2026-12-03','2026-12-04',$2,$3,$4)",[id,source,status,room]);
    }
    let queue=await motorAssignmentQueue(pool);expect(queue.total).toBe(2);expect(queue.items.map(i=>i.id).sort()).toEqual(['web-empty','web-provisional']);
    await pool.query("UPDATE reservations SET status='confirmed' WHERE id='web-provisional'");queue=await motorAssignmentQueue(pool);expect(queue.total).toBe(1);expect(queue.items[0].id).toBe('web-empty');
  });
});
