import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { BOOKING_HOTEL_INFO_CORRECTION_SQL } from '../bookingHotelInfoCorrection';
import { BOOKING_BED_PREFERENCES_SCHEMA_SQL } from '../bookingEngineSchema';

const enabled = !!process.env.DATABASE_URL;
const pool = enabled ? new pg.Pool({ connectionString: process.env.DATABASE_URL }) : null;
afterAll(async () => { await pool?.end(); });
async function isolated(action: (client: pg.PoolClient) => Promise<void>) {
  const url = new URL(process.env.DATABASE_URL!);
  if (!['localhost', '127.0.0.1'].includes(url.hostname) || !/test/.test(url.pathname)) throw Error('Local test database required');
  const client = await pool!.connect();
  try { await client.query('BEGIN'); await action(client); }
  finally { await client.query('ROLLBACK'); client.release(); }
}
describe.skipIf(!enabled)('booking public information and category bed upgrades', () => {
  it('corrects only the obsolete settings once, audits both values and preserves later edits', async () => isolated(async client => {
    await client.query(`CREATE TEMP TABLE system_settings(id text PRIMARY KEY,key text UNIQUE,value text,updated_at timestamp,updated_by text) ON COMMIT DROP;
      CREATE TEMP TABLE audit_logs(user_name text,action text,module text,entity_type text,entity_id text,description text,details text,timestamp timestamp) ON COMMIT DROP;
      INSERT INTO system_settings(id,key,value) VALUES ('address','hotel_address','Alameda de la Federacion 343, Parana, Entre Rios'),('checkout','check_out_time','11:00'),('rate','tax_rate','21');`);
    await client.query(BOOKING_HOTEL_INFO_CORRECTION_SQL);
    expect((await client.query('SELECT key,value FROM system_settings ORDER BY key')).rows).toEqual([
      {key:'check_out_time',value:'10:00'}, {key:'hotel_address',value:'Alameda de la Federación 698, Paraná, Entre Ríos'}, {key:'tax_rate',value:'21'},
    ]);
    const audit = JSON.parse((await client.query('SELECT details FROM audit_logs')).rows[0].details);
    expect(audit.changes).toHaveLength(2);
    expect(audit.changes).toContainEqual({key:'check_out_time',before:'11:00',after:'10:00'});
    await client.query("UPDATE system_settings SET value='11:00' WHERE key='check_out_time'");
    await client.query(BOOKING_HOTEL_INFO_CORRECTION_SQL);
    expect((await client.query("SELECT value FROM system_settings WHERE key='check_out_time'")).rows[0].value).toBe('11:00');
    expect((await client.query('SELECT count(*)::int AS n FROM audit_logs')).rows[0].n).toBe(1);
  }));
  it('preserves settings that have already been deliberately customized', async () => isolated(async client => {
    await client.query(`CREATE TEMP TABLE system_settings(id text PRIMARY KEY,key text UNIQUE,value text,updated_at timestamp,updated_by text) ON COMMIT DROP;
      CREATE TEMP TABLE audit_logs(user_name text,action text,module text,entity_type text,entity_id text,description text,details text,timestamp timestamp) ON COMMIT DROP;
      INSERT INTO system_settings(id,key,value) VALUES ('address','hotel_address','Dirección personalizada'),('checkout','check_out_time','12:00');`);
    await client.query(BOOKING_HOTEL_INFO_CORRECTION_SQL);
    expect((await client.query('SELECT value FROM system_settings ORDER BY key')).rows.map(r=>r.value)).toEqual(['12:00','Dirección personalizada']);
  }));
  it('initializes Ejecutiva with two layouts without changing prices or later category edits', async () => isolated(async client => {
    await client.query(`CREATE TEMP TABLE room_types(id varchar PRIMARY KEY,name text) ON COMMIT DROP;
      CREATE TEMP TABLE booking_engine_configs(room_type_id varchar PRIMARY KEY,rate_plan_id varchar,discount_percent numeric,updated_at timestamp DEFAULT now()) ON COMMIT DROP;
      INSERT INTO room_types VALUES ('exec','Ejecutiva'),('premium','Premium');
      INSERT INTO booking_engine_configs VALUES ('exec','existing-plan',15,now()),('premium','other-plan',5,now());`);
    await client.query(BOOKING_BED_PREFERENCES_SCHEMA_SQL);
    expect((await client.query("SELECT rate_plan_id,discount_percent::text,bed_preferences FROM booking_engine_configs WHERE room_type_id='exec'")).rows[0]).toEqual({rate_plan_id:'existing-plan',discount_percent:'15',bed_preferences:['Doble matrimonial','Camas separadas']});
    expect((await client.query("SELECT bed_preferences FROM booking_engine_configs WHERE room_type_id='premium'")).rows[0].bed_preferences).toBeNull();
    await client.query("UPDATE booking_engine_configs SET bed_preferences='[]'::jsonb WHERE room_type_id='exec'");
    await client.query(BOOKING_BED_PREFERENCES_SCHEMA_SQL);
    expect((await client.query("SELECT bed_preferences FROM booking_engine_configs WHERE room_type_id='exec'")).rows[0].bed_preferences).toEqual([]);
  }));
});
