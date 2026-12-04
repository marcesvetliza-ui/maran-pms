import express from 'express';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { beforeAll, afterAll, afterEach, describe, it, expect, vi } from 'vitest';

vi.mock('../auth', () => ({ requireAuth: (req: any, _res: any, next: any) => {
  req.user = { id: 'floor-test', role: 'maintenance', username: 'floor-test', fullName: 'Operador fixture' }; next();
}, requirePermission: () => (_req: any, _res: any, next: any) => next() }));
vi.mock('../permissions', () => ({ hasPermission: () => true }));
const url = process.env.DATABASE_URL;
const enabled = !!url && process.env.ALLOW_DESTRUCTIVE_PG_TESTS === 'true';
if (enabled) { const parsed = new URL(url!); if (!['127.0.0.1', 'localhost'].includes(parsed.hostname) || !/(^|_)test(_|$)/.test(parsed.pathname.slice(1))) throw Error('Use a disposable local test database'); }

describe.skipIf(!enabled)('One floor work order with multiple physical room blocks', () => {
  let pool: pg.Pool, server: http.Server, origin: string;
  const suffix = randomUUID(), type = 'floor-type-' + suffix, title = 'Gigared fixture ' + suffix;
  const ids = [9, 10, 11].map(floor => `floor-${floor}-${suffix}`);
  const payload = () => ({ title, category: 'general', priority: 'medium', status: 'pending', roomId: null,
    blockRoomIds: ids, blockFrom: '2097-12-15', blockTo: '2097-12-17', blockedBy: 'forged creator' });
  async function request(method: string, path: string, body?: any) {
    const response = await fetch(origin + path, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  }
  async function counts() { return (await pool.query(`SELECT (SELECT count(*)::int FROM work_orders WHERE title=$1) AS orders,(SELECT count(*)::int FROM maintenance_blocks WHERE room_id=ANY($2::varchar[])) AS blocks`, [title, ids])).rows[0]; }
  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url });
    await pool.query(`INSERT INTO room_types(id,code,name) VALUES($1,$2,'Floor fixture')`, [type, type]);
    for (const [index, id] of ids.entries()) await pool.query(`INSERT INTO rooms(id,room_number,room_type_id,floor,status) VALUES($1,$2,$3,$4,'available')`, [id, `floor-${index}-${suffix}`, type, 9 + index]);
    const app = express(); app.use(express.json()); (await import('../routes/maintenance')).registerMaintenanceRoutes(app);
    server = http.createServer(app); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address(); if (!address || typeof address === 'string') throw Error('Missing local port'); origin = `http://127.0.0.1:${address.port}`;
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await pool.query(`DELETE FROM maintenance_blocks WHERE room_id=ANY($1::varchar[])`, [ids]);
    await pool.query(`DELETE FROM work_orders WHERE title=$1`, [title]);
  });
  afterAll(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.query(`DELETE FROM rooms WHERE id=ANY($1::varchar[])`, [ids]); await pool.query(`DELETE FROM room_types WHERE id=$1`, [type]);
    await pool.end(); await (await import('../db')).pool.end();
  });
  it('creates one order, one creator and one block per selected room, visible from every room', async () => {
    const created = await request('POST', '/api/maintenance/work-orders', payload());
    expect(created.status).toBe(201); expect(await counts()).toEqual({ orders: 1, blocks: 3 });
    expect(created.body).toMatchObject({ title, roomId: null, location: 'Pisos 9, 10, 11', reportedBy: 'Operador fixture' });
    expect(created.body.maintenanceBlocks).toHaveLength(3);
    expect(created.body.maintenanceBlocks.every((b: any) => b.workOrderId === created.body.id && b.blockedBy === 'floor-test')).toBe(true);
    for (const roomId of ids) {
      const read = await request('GET', '/api/maintenance/work-orders?roomId=' + roomId);
      expect(read.body.filter((o: any) => o.id === created.body.id)).toHaveLength(1);
      expect(read.body.find((o: any) => o.id === created.body.id).maintenanceBlocks).toHaveLength(3);
    }
    expect((await request('GET', '/api/maintenance/work-orders/' + created.body.id)).body.maintenanceBlocks).toHaveLength(3);
    const finished = await request('PATCH', '/api/maintenance/work-orders/' + created.body.id, { status: 'completed' });
    expect(finished.body.status).toBe('completed'); expect(await counts()).toEqual({ orders: 1, blocks: 3 });
  });
  it('edits or removes one room block without deleting the shared order or the other room blocks', async () => {
    const created = (await request('POST', '/api/maintenance/work-orders', payload())).body;
    const block = created.maintenanceBlocks[0];
    expect((await request('PATCH', '/api/maintenance/blocks/' + block.id, { blockFrom: '2097-12-16', blockTo: '2097-12-18' })).status).toBe(200);
    const blocks = (await request('GET', '/api/maintenance/work-orders/' + created.id)).body.maintenanceBlocks;
    expect(blocks.find((b: any) => b.id === block.id).blockFrom).toBe('2097-12-16');
    expect(blocks.filter((b: any) => b.id !== block.id).every((b: any) => b.blockFrom === '2097-12-15')).toBe(true);
    expect((await request('DELETE', '/api/maintenance/blocks/' + block.id)).status).toBe(204);
    expect(await counts()).toEqual({ orders: 1, blocks: 2 });
    expect((await request('DELETE', '/api/maintenance/work-orders/' + created.id)).status).toBe(204);
    expect(await counts()).toEqual({ orders: 0, blocks: 0 });
  });
  it('rolls back the order and earlier blocks if any room block fails', async () => {
    const { storage } = await import('../db-storage');
    const original = storage.createMaintenanceBlock.bind(storage);
    vi.spyOn(storage, 'createMaintenanceBlock').mockImplementationOnce(original).mockRejectedValueOnce(Error('Synthetic second room failure'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await request('POST', '/api/maintenance/work-orders', payload())).status).toBe(500);
    expect(await counts()).toEqual({ orders: 0, blocks: 0 });
  });
  it.each([
    { blockRoomIds: [] }, { blockRoomIds: [ids[0], ids[0]] }, { blockRoomIds: ['missing-room'] },
    { blockFrom: '2097-02-30' }, { blockFrom: '2097-12-18', blockTo: '2097-12-15' },
  ])('rejects an invalid selection without creating a partial order: %j', async invalid => {
    expect((await request('POST', '/api/maintenance/work-orders', { ...payload(), ...invalid })).status).toBe(400);
    expect(await counts()).toEqual({ orders: 0, blocks: 0 });
  });
});
