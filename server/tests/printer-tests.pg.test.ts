import express from 'express';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';

const testUrl = process.env.DATABASE_URL;
const enabled = !!testUrl && process.env.ALLOW_DESTRUCTIVE_PG_TESTS === 'true';
if (enabled) {
  const parsed = new URL(testUrl!);
  if (!['localhost', '127.0.0.1'].includes(parsed.hostname) || !/(^|_)test(_|$)/.test(parsed.pathname.slice(1))) throw Error('Printer tests require a disposable local database');
}
describe.skipIf(!enabled)('Explicit printer tests with real admin sessions and PostgreSQL', () => {
  let pool: pg.Pool, server: http.Server, url: string, admin = '', staff = '', before: any;
  const adminId = randomUUID(), staffId = randomUUID(), suffix = randomUUID(), password = randomUUID();
  async function api(method: string, path: string, body?: unknown, cookie = admin) {
    const response = await fetch(url + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] || '' };
  }
  async function preserved() { return (await pool.query(`SELECT (SELECT count(*) FROM payments) AS payments,(SELECT count(*) FROM work_orders) AS orders,(SELECT count(*) FROM restaurant_orders) AS restaurant,(SELECT count(*) FROM cash_movements) AS cash,(SELECT value FROM system_settings WHERE key='kitchen_printing_controls_v1') AS switches`)).rows[0]; }
  beforeAll(async () => {
    vi.stubEnv('SESSION_SECRET', randomUUID());
    vi.stubEnv('OPENAI_API_KEY', 'unused-local-test'); vi.stubEnv('AI_INTEGRATIONS_OPENAI_API_KEY', 'unused-local-test'); vi.stubEnv('AI_INTEGRATIONS_OPENAI_BASE_URL', 'http://127.0.0.1:1');
    pool = new pg.Pool({ connectionString: testUrl });
    const { setupAuth, hashPassword } = await import('../auth');
    const hash = await hashPassword(password);
    await pool.query(`INSERT INTO system_users(id,username,password,email,full_name,role,is_active,created_at) VALUES($1,$2,$3,$4,'Printer admin','admin','true',now()),($5,$6,$3,$7,'Printer staff','restaurant','true',now())`, [adminId, `printer-admin-${suffix}`, hash, `admin-${suffix}@example.invalid`, staffId, `printer-staff-${suffix}`, `staff-${suffix}@example.invalid`]);
    before = await preserved();
    const app = express(); app.use(express.json()); setupAuth(app);
    server = http.createServer(app);
    await (await import('../routes')).registerRoutes(server, app); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); url = `http://127.0.0.1:${(server.address() as any).port}`;
    admin = (await api('POST', '/api/auth/login', { username: `printer-admin-${suffix}`, password }, '')).cookie;
    staff = (await api('POST', '/api/auth/login', { username: `printer-staff-${suffix}`, password }, '')).cookie;
    expect(admin).not.toBe(''); expect(staff).not.toBe('');
  }, 60000);
  afterAll(async () => {
    if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
    if (pool) {
      expect(await preserved()).toEqual(before);
      await pool.query('DELETE FROM kitchen_printer_tests WHERE created_by=$1', [adminId]);
      await pool.query('DELETE FROM audit_logs WHERE user_id=ANY($1::varchar[])', [[adminId, staffId]]);
      await pool.query('DELETE FROM system_users WHERE id=ANY($1::varchar[])', [[adminId, staffId]]); await pool.end();
    }
    await (await import('../db')).pool.end(); vi.unstubAllEnvs();
  });
  it('rejects anonymous and non-admin reads, preparation and confirmation', async () => {
    for (const [method, path, body] of [['GET', '/api/kitchen-printing/tests', undefined], ['POST', '/api/kitchen-printing/tests', { id: randomUUID(), destination: 'bar', copyOf: null }], ['PATCH', `/api/kitchen-printing/tests/${randomUUID()}`, { status: 'printed' }]] as const) {
      expect((await api(method, path, body, '')).status).toBe(401);
      expect((await api(method, path, body, staff)).status).toBe(403);
    }
  });
  it('allows only the three configured destinations and a fixed test contract', async () => {
    for (const destination of ['http://example.invalid', 'Microsoft Print to PDF', 'BAR']) expect((await api('POST', '/api/kitchen-printing/tests', { id: randomUUID(), destination, copyOf: null })).status).toBe(400);
    expect((await api('POST', '/api/kitchen-printing/tests', { id: randomUUID(), destination: 'bar', copyOf: null, ticket: 'Real order' })).status).toBe(400);
    expect((await api('PATCH', `/api/kitchen-printing/tests/${randomUUID()}`, { status: 'queued' })).status).toBe(400);
  });
  it('persists an uncertain intent before returning the strict Windows payload, without modifying orders or switches', async () => {
    const expected = { cold: 'EPSON TM-U220 - COCINA FRÍA', hot: 'EPSON TM-U220 - COCINA CALIENTE', bar: 'Maran_Barra' };
    for (const [destination, windowsName] of Object.entries(expected)) {
      const result = await api('POST', '/api/kitchen-printing/tests', { id: randomUUID(), destination, copyOf: null });
      expect(result.status).toBe(201); expect(result.data.job.status).toBe('uncertain');
      expect(result.data.payload).toEqual({ esTicket: true, nombreImpresora: windowsName, ticket: expect.stringContaining('PRUEBA - NO PREPARAR\nMARAN - ') });
      expect(result.data.payload.ticket).toContain('Sin pedido real.'); expect(result.data.payload.ticket).not.toMatch(/[^\x00-\x7F]/);
      const stored = (await pool.query('SELECT status,created_by FROM kitchen_printer_tests WHERE id=$1', [result.data.job.id])).rows[0];
      expect(stored).toEqual({ status: 'uncertain', created_by: adminId });
    }
    expect(await preserved()).toEqual(before);
  });
  it('refuses replay and stale history across concurrent requests; an explicit repeat is a COPIA', async () => {
    const previous = (await api('GET', '/api/kitchen-printing/tests')).data.find((item: any) => item.destination === 'cold');
    const input = { id: randomUUID(), destination: 'cold', copyOf: previous.id };
    const results = await Promise.all([api('POST', '/api/kitchen-printing/tests', input), api('POST', '/api/kitchen-printing/tests', input)]);
    expect(results.map(item => item.status).sort()).toEqual([201, 409]);
    const success = results.find(item => item.status === 201)!;
    expect(success.data.payload.ticket).toContain(`COPIA DE PRUEBA\nOriginal: ${previous.id}`);
    expect((await api('POST', '/api/kitchen-printing/tests', { ...input, id: randomUUID() })).status).toBe(409);
    expect((await api('POST', '/api/kitchen-printing/tests', { id: randomUUID(), destination: 'hot', copyOf: input.id })).status).toBe(409);
  });
  it('keeps HTTP response separate from paper and cannot overwrite a physical confirmation with a late receipt', async () => {
    const latest = (await api('GET', '/api/kitchen-printing/tests')).data.find((item: any) => item.destination === 'bar');
    expect((await api('PATCH', `/api/kitchen-printing/tests/${latest.id}`, { status: 'responded' })).data.status).toBe('responded');
    expect((await api('PATCH', `/api/kitchen-printing/tests/${latest.id}`, { status: 'printed' })).data.status).toBe('printed');
    expect((await api('PATCH', `/api/kitchen-printing/tests/${latest.id}`, { status: 'uncertain' })).status).toBe(409);
    expect((await api('GET', '/api/kitchen-printing/tests')).data.find((item: any) => item.id === latest.id).status).toBe('printed');
  });
  it('preserves uncertain attempts and confirmations when startup migrations run again', async () => {
    const history = (await api('GET', '/api/kitchen-printing/tests')).data;
    await (await import('../migrate')).runMigrations();
    expect((await api('GET', '/api/kitchen-printing/tests')).data).toEqual(history);
  }, 60000);
});
