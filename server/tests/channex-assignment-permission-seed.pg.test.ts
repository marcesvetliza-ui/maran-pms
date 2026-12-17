import { afterAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { CHANNEX_ASSIGNMENT_PERMISSION_SEED_SQL } from '../channex/assignmentPermissionSeed';

const enabled = !!process.env.DATABASE_URL;
const pool = enabled ? new pg.Pool({ connectionString: process.env.DATABASE_URL }) : null;
afterAll(async () => { await pool?.end(); });

describe.skipIf(!enabled)('exceptional OTA assignment permission upgrade', () => {
  it('copies existing operators, preserves other grants, and never restores revoked access', async () => {
    const url = new URL(process.env.DATABASE_URL!);
    if (!['localhost', '127.0.0.1'].includes(url.hostname) || !/test/.test(url.pathname)) throw Error('Local test database required');
    const client = await pool!.connect();
    try {
      await client.query('BEGIN');
      // Temporary tables shadow production-shaped names on this connection only.
      await client.query(`CREATE TEMP TABLE role_permissions (role text, resource_key text, UNIQUE(role, resource_key)) ON COMMIT DROP;
        CREATE TEMP TABLE resource_permission_seeds (resource_key text PRIMARY KEY) ON COMMIT DROP;
        INSERT INTO role_permissions VALUES ('custom_operator','api:ota:config'), ('jefe_recepcion','api:ota:config'), ('reception','api:ota:bookings');`);
      await client.query(CHANNEX_ASSIGNMENT_PERMISSION_SEED_SQL);
      const grants = async () => (await client.query("SELECT role FROM role_permissions WHERE resource_key='api:ota:assignmentExceptions' ORDER BY role")).rows.map(r => r.role);
      expect(await grants()).toEqual(['admin', 'custom_operator', 'jefe_recepcion', 'reception']);
      expect((await client.query("SELECT role FROM role_permissions WHERE resource_key='api:ota:config' ORDER BY role")).rows.map(r => r.role)).toEqual(['custom_operator', 'jefe_recepcion']);
      await client.query("DELETE FROM role_permissions WHERE role='reception' AND resource_key='api:ota:assignmentExceptions'");
      await client.query(CHANNEX_ASSIGNMENT_PERMISSION_SEED_SQL);
      expect(await grants()).toEqual(['admin', 'custom_operator', 'jefe_recepcion']);
      expect((await client.query("SELECT 1 FROM role_permissions WHERE role='reception' AND resource_key='api:ota:bookings'")).rowCount).toBe(1);
      expect((await client.query('SELECT count(*)::int AS n FROM resource_permission_seeds')).rows[0].n).toBe(1);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
});
