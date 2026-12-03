import express from 'express';
import type { Server } from 'node:http';
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../channex/access', () => ({ requireChannex: (cap: string) => (req: any, res: any, next: any) => {
  if (!req.headers['x-role']) return res.sendStatus(401);
  if (cap !== 'config' || req.headers['x-role'] !== 'admin') return res.sendStatus(403);
  req.user = { id: 'operator', username: 'admin' }; next();
} }));
import { registerOtaOriginAgencyRoutes } from '../channex/agencyOrigin';
let server: Server;
afterEach(async () => { if (server) await new Promise<void>(resolve => server.close(() => resolve())); });
async function start(query: any) {
  const app = express(); app.use(express.json()); registerOtaOriginAgencyRoutes(app, { query } as any);
  server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
  return `http://127.0.0.1:${(server.address() as any).port}/api/channex/connections/connection/agency-mappings`;
}
it('requires the existing OTA configuration capability before reading or writing mappings', async () => {
  const query = vi.fn(), url = await start(query);
  for (const method of ['GET', 'PUT']) {
    expect((await fetch(url, { method })).status).toBe(401);
    expect((await fetch(url, { method, headers: { 'x-role': 'reception' } })).status).toBe(403);
  }
  expect(query).not.toHaveBeenCalled();
});
it('validates mapping inputs and never accepts payer or rate modifications', async () => {
  const query = vi.fn(), url = await start(query);
  for (const body of [{ channel: '', agencyId: null }, { channel: 'Booking.com', agencyId: '' }, { channel: 'Booking.com', agencyId: 'agency', billingTarget: 'agency' }, { channel: 'Booking.com', agencyId: 'agency', ratePlanId: 'plan' }]) {
    const response = await fetch(url, { method: 'PUT', headers: { 'x-role': 'admin', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    expect(response.status).toBe(400);
  }
  expect(query).not.toHaveBeenCalled();
});
it('returns a non-cacheable mapping view for an authorized configurator', async () => {
  const query = vi.fn(async (text: string) => text.startsWith('SELECT id FROM channex_connections') ? { rowCount: 1, rows: [{ id: 'connection' }] } : { rowCount: 0, rows: [] });
  const response = await fetch(await start(query), { headers: { 'x-role': 'admin' } });
  expect(response.status).toBe(200); expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toMatchObject({ channels: expect.arrayContaining([{ key: 'booking', name: 'Booking.com' }]), mappings: [], agencies: [] });
});
