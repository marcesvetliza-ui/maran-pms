import express from 'express';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const databaseUrl = process.env.DATABASE_URL;
const enabled = !!databaseUrl && process.env.ALLOW_DESTRUCTIVE_PG_TESTS === 'true';
if (enabled) {
  const parsed = new URL(databaseUrl!);
  if (!['localhost', '127.0.0.1'].includes(parsed.hostname) || !/(^|_)test(_|$)/.test(parsed.pathname.slice(1))) throw Error('Maintenance conflicts require a disposable local database');
}
vi.mock('../auth', () => ({
  requireAuth: (req: any, _res: any, next: () => void) => { req.user = { id: 'conflict-fixture', username: 'Maintenance fixture', role: 'maintenance' }; next(); },
  requirePermission: () => (_req: any, _res: any, next: () => void) => next(),
}));
describe.skipIf(!enabled)('Maintenance warning uses physical room assignments without changing reservations', () => {
  let pool: pg.Pool, server: http.Server, url: string;
  const suffix = randomUUID(), typeId = 'block-conflict-type-' + suffix, guestId = 'block-conflict-guest-' + suffix;
  const roomId = 'block-conflict-1002-' + suffix, otherRoom = 'block-conflict-other-' + suffix;
  const ids: string[] = [];
  async function reservation(from: string, to: string, status = 'confirmed', history: any[] = [], currentRoom = roomId) {
    const id = 'block-conflict-' + randomUUID(); ids.push(id);
    await pool.query(`INSERT INTO reservations(id,reservation_code,guest_id,room_id,room_type_id,check_in_date,check_out_date,status,room_history,nights,base_rate_per_night,final_rate_per_night,total_room_amount,notes,created_at)
      VALUES($1::text,$1::text,$2,$3,$4,$5,$6,$7,$8::jsonb,2,147000,147000,294000,'Preservar reserva',now())`, [id, guestId, currentRoom, typeId, from, to, status, JSON.stringify(history)]);
    return id;
  }
  async function conflicts(room = roomId, from = '2026-12-15', to = '2026-12-16') {
    const response = await fetch(`${url}/api/maintenance/blocks/check-conflicts?roomId=${encodeURIComponent(room)}&from=${from}&to=${to}`);
    expect(response.status).toBe(200); return response.json() as Promise<any[]>;
  }
  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: databaseUrl });
    await pool.query(`INSERT INTO room_types(id,code,name) VALUES($1,$2,'Conflicts fixture')`, [typeId, 'conflict-' + suffix]);
    await pool.query(`INSERT INTO rooms(id,room_number,room_type_id,floor,status) VALUES($1,$2,$3,10,'available'),($4,$5,$3,11,'available')`, [roomId, '1002-' + suffix.slice(0, 6), typeId, otherRoom, '1102-' + suffix.slice(0, 6)]);
    await pool.query(`INSERT INTO guests(id,first_name,last_name) VALUES($1,'Huésped','de prueba')`, [guestId]);
    await (await import('../permissions')).loadRolePermissionsCache();
    const { storage } = await import('../db-storage');
    vi.spyOn(storage, 'generateWorkOrderCode').mockReturnValue('OT-conflict-' + suffix);
    const app = express(); app.use(express.json());
    (await import('../routes/maintenance')).registerMaintenanceRoutes(app);
    server = http.createServer(app); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as any).port}`;
  });
  afterAll(async () => {
    if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
    if (pool) {
      await pool.query('DELETE FROM maintenance_blocks WHERE room_id=ANY($1::varchar[])', [[roomId, otherRoom]]);
      await pool.query('DELETE FROM work_orders WHERE room_id=ANY($1::varchar[])', [[roomId, otherRoom]]);
      await pool.query('DELETE FROM reservations WHERE id=ANY($1::varchar[])', [ids]);
      await pool.query('DELETE FROM rooms WHERE id=ANY($1::varchar[])', [[roomId, otherRoom]]);
      await pool.query('DELETE FROM guests WHERE id=$1', [guestId]);
      await pool.query('DELETE FROM room_types WHERE id=$1', [typeId]); await pool.end();
    }
    await (await import('../db')).pool.end(); vi.restoreAllMocks();
  });
  it('warns for a reservation arriving on 15/12, with guest and dates, before creating anything', async () => {
    const id = await reservation('2026-12-15', '2026-12-17');
    const before = (await pool.query('SELECT * FROM reservations WHERE id=$1', [id])).rows[0];
    expect(await conflicts()).toContainEqual({ id, guestName: 'Huésped de prueba', checkInDate: '2026-12-15', checkOutDate: '2026-12-17', status: 'confirmed' });
    expect((await pool.query('SELECT count(*)::int AS n FROM maintenance_blocks WHERE room_id=$1', [roomId])).rows[0].n).toBe(0);
    expect((await pool.query('SELECT * FROM reservations WHERE id=$1', [id])).rows[0]).toEqual(before);
  });
  it('does not confuse adjacent checkout/arrival with an occupied night or include cancelled/checked-out stays', async () => {
    const adjacentOut = await reservation('2026-12-14', '2026-12-15');
    const adjacentIn = await reservation('2026-12-16', '2026-12-17');
    const cancelled = await reservation('2026-12-15', '2026-12-17', 'cancelled');
    const checkedOut = await reservation('2026-12-15', '2026-12-17', 'checked_out');
    const found = (await conflicts()).map(item => item.id);
    for (const id of [adjacentOut, adjacentIn, cancelled, checkedOut]) expect(found).not.toContain(id);
  });
  it('detects the night assigned in room history even when the current room is different', async () => {
    const id = await reservation('2026-12-15', '2026-12-17', 'checked_in', [{ roomId, roomTypeId: typeId, from: '2026-12-15', to: '2026-12-16' }], otherRoom);
    expect((await conflicts()).map(item => item.id)).toContain(id);
    expect((await conflicts(otherRoom)).map(item => item.id)).not.toContain(id);
    expect((await conflicts(otherRoom, '2026-12-16', '2026-12-17')).map(item => item.id)).toContain(id);
    expect((await conflicts(roomId, '2026-12-16', '2026-12-17')).map(item => item.id)).not.toContain(id);
  });
  it('can schedule a block after explicit confirmation while preserving the reservation and its price', async () => {
    const id = await reservation('2026-12-15', '2026-12-17');
    const before = (await pool.query('SELECT * FROM reservations WHERE id=$1', [id])).rows[0];
    expect((await conflicts()).map(item => item.id)).toContain(id);
    const response = await fetch(url + '/api/maintenance/work-orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'Programación piso 10', roomId, category: 'general', priority: 'medium', status: 'pending', blockRoom: true, blockFrom: '2026-12-15', blockTo: '2026-12-16', blockedBy: 'Maintenance fixture' }) });
    if (response.status !== 201) throw Error(`Unexpected maintenance response ${response.status}: ${await response.text()}`);
    const order = await response.json();
    expect(order.maintenanceBlock).toMatchObject({ roomId, blockFrom: '2026-12-15', blockTo: '2026-12-16' });
    expect((await pool.query('SELECT * FROM reservations WHERE id=$1', [id])).rows[0]).toEqual(before);
    // Model the subsequent physical reassignment without touching the existing block.
    await pool.query('UPDATE reservations SET room_id=$2 WHERE id=$1', [id, otherRoom]);
    expect((await conflicts()).map(item => item.id)).not.toContain(id);
    expect((await pool.query('SELECT room_id,block_from::text,block_to::text FROM maintenance_blocks WHERE id=$1', [order.maintenanceBlock.id])).rows[0]).toEqual({ room_id: roomId, block_from: '2026-12-15', block_to: '2026-12-16' });
  });
});
