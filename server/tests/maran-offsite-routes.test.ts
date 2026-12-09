import express from 'express';
import { beforeEach, expect, it, vi } from 'vitest';
import { registerMaranOffsiteRoutes } from '../maran-offsite-routes';
import { setRolePermissionsCacheForTests } from '../permissions';

const state = vi.hoisted(() => ({ status: vi.fn(), check: vi.fn(), capture: vi.fn() }));
vi.mock('../maran-offsite/runner.mjs', () => ({ status: state.status, checkReady: state.check, capture: state.capture }));
// Real authentication, 2FA, role and permission guards. No database or outbound
// producer is available to this endpoint test.
vi.mock('../db', () => ({ db: { select: vi.fn() }, pool: { query: vi.fn(), connect: vi.fn() } }));

async function request(role: string | null, method: string, suffix = '', options: { headers?: Record<string, string>; body?: any; pending?: boolean } = {}) {
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => {
    req.isAuthenticated = (() => role !== null) as any;
    if (role) req.user = { id: 'invented-admin', role } as any;
    req.session = { pending2FA: options.pending === true } as any;
    next();
  });
  registerMaranOffsiteRoutes(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const port = (server.address() as { port: number }).port;
    const response = await fetch(`http://127.0.0.1:${port}/api/admin/backup/offsite${suffix}`, {
      method, headers: { origin: 'https://maranpms.com.ar', 'sec-fetch-site': 'same-origin',
        'content-type': 'application/json', ...options.headers },
      body: method === 'POST' ? JSON.stringify(options.body || {}) : undefined,
    });
    return { status: response.status, body: await response.json(), cache: response.headers.get('cache-control') };
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
}
beforeEach(() => {
  vi.resetAllMocks();
  setRolePermissionsCacheForTests([{ role: 'admin', resourceKey: 'api:admin:backup' }]);
  state.status.mockResolvedValue({ available: true, configured: true, active: false, automatic: false });
  state.check.mockResolvedValue({ ok: true, automatic: false, restorationVerified: false });
  state.capture.mockResolvedValue({ state: 'stored_verified', restorationVerified: false });
});
it.each([['GET', ''], ['POST', '/check'], ['POST', '/capture']])('rejects unauthenticated requests before producer access: %s %s', async (method, suffix) => {
  expect((await request(null, method, suffix)).status).toBe(401);
  expect(state.status).not.toHaveBeenCalled(); expect(state.check).not.toHaveBeenCalled(); expect(state.capture).not.toHaveBeenCalled();
});
it.each(['manager', 'reception', 'comercial'])('rejects %s even if the backup permission were assigned', async role => {
  setRolePermissionsCacheForTests([{ role: role as any, resourceKey: 'api:admin:backup' }]);
  expect((await request(role, 'POST', '/capture', { body: { confirmation: 'create-maran-copy' } })).status).toBe(403);
  expect(state.status).not.toHaveBeenCalled(); expect(state.capture).not.toHaveBeenCalled();
});
it('requires completed 2FA and the explicit backup permission', async () => {
  expect((await request('admin', 'GET', '', { pending: true })).status).toBe(401);
  setRolePermissionsCacheForTests([]);
  expect((await request('admin', 'GET')).status).toBe(403);
  expect(state.status).not.toHaveBeenCalled();
});
it.each([{ origin: 'https://demo.maranpms.com.ar' }, { 'sec-fetch-site': 'cross-site' }, { 'content-type': 'text/plain' }])('rejects cross-origin or non-JSON writes before checking or capturing: %j', async headers => {
  expect((await request('admin', 'POST', '/check', { headers })).status).toBe(403);
  expect(state.check).not.toHaveBeenCalled(); expect(state.capture).not.toHaveBeenCalled();
});
it('keeps readiness read-only and never starts capture as a side effect', async () => {
  const result = await request('admin', 'POST', '/check');
  expect(result.status).toBe(200); expect(result.cache).toContain('no-store');
  expect(result.body.restorationVerified).toBe(false); expect(state.check).toHaveBeenCalledTimes(1); expect(state.capture).not.toHaveBeenCalled();
});
it('requires explicit manual capture and ignores caller-supplied sources', async () => {
  expect((await request('admin', 'POST', '/capture')).status).toBe(400); expect(state.capture).not.toHaveBeenCalled();
  const result = await request('admin', 'POST', '/capture', { body: { confirmation: 'create-maran-copy', bucket: 'wrong', databaseUrl: 'unreviewed', fileRoot: '/etc' } });
  expect(result.status).toBe(202); expect(state.capture).toHaveBeenCalledTimes(1);
  expect(state.capture.mock.calls[0][0] === process.env).toBe(true);
});
it('blocks disabled or already running capture and sanitizes unexpected status errors', async () => {
  state.status.mockResolvedValueOnce({ configured: false, active: false, error: 'MANUAL_BACKUP_DISABLED' });
  expect((await request('admin', 'POST', '/capture', { body: { confirmation: 'create-maran-copy' } })).status).toBe(409);
  state.status.mockResolvedValueOnce({ configured: true, active: true });
  expect((await request('admin', 'POST', '/capture', { body: { confirmation: 'create-maran-copy' } })).status).toBe(409);
  expect(state.capture).not.toHaveBeenCalled();
  state.status.mockRejectedValueOnce(Error('SENSITIVE_INTERNAL_DETAIL'));
  const result = await request('admin', 'GET'); expect(result.status).toBe(503);
  expect(JSON.stringify(result.body)).not.toContain('SENSITIVE_INTERNAL_DETAIL');
});
