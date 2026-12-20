import express from 'express';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
const source = vi.hoisted(() => ({ packages: vi.fn(), segments: vi.fn(), company: vi.fn() }));
vi.mock('../db', () => ({ db: {}, withReadOnlyDatabaseTransaction: vi.fn() }));
vi.mock('../commercialReports', async original => ({ ...await original<typeof import('../commercialReports')>(), getPackageSalesReport: source.packages, getReservationSegmentsReport: source.segments, getCompanyCommercialSummary: source.company }));
vi.mock('../auth', () => ({ requireAuth: (req: any, res: any, next: any) => req.headers['x-test-user'] ? next() : res.status(401).json({}), requirePermission: (key: string) => (req: any, res: any, next: any) => req.headers['x-test-permission'] === key ? next() : res.status(403).json({}) }));
import { registerCommercialReportRoutes } from '../routes/commercialReports';
let server: ReturnType<ReturnType<typeof express>['listen']>, base: string;
beforeAll(async () => { const app = express(); registerCommercialReportRoutes(app); server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve)); base = `http://127.0.0.1:${(server.address() as any).port}`; });
afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });
beforeEach(() => { vi.clearAllMocks(); source.packages.mockResolvedValue({ rows: [] }); source.segments.mockResolvedValue({ total: 0 }); source.company.mockResolvedValue(null); });
const get = (path: string, permission = 'sidebar:/reports', authenticated = true) => fetch(base + path, { headers: { ...(authenticated ? { 'x-test-user': 'synthetic' } : {}), 'x-test-permission': permission } });
it.each(['package-sales', 'reservation-segments'])('guards %s and rejects invalid dates before querying', async path => {
  const endpoint = `/api/reports/commercial/${path}`;
  expect((await get(endpoint, 'sidebar:/reports', false)).status).toBe(401);
  expect((await get(endpoint, 'sidebar:/companies')).status).toBe(403);
  for (const query of ['', '?from=2026-02-30&to=2026-03-01', '?from=2026-12-31&to=2026-12-01', '?from[]=2026-12-01&to=2026-12-31']) expect((await get(endpoint + query)).status).toBe(400);
  expect(source.packages).not.toHaveBeenCalled(); expect(source.segments).not.toHaveBeenCalled();
  expect((await get(endpoint + '?from=2026-12-01&to=2026-12-31')).status).toBe(200);
});
it('requires company access and returns missing/error states instead of fabricated metrics', async () => {
  const path = '/api/companies/a/commercial-summary';
  expect((await get(path)).status).toBe(403); expect(source.company).not.toHaveBeenCalled();
  expect((await get(path, 'sidebar:/companies')).status).toBe(404);
  source.company.mockRejectedValueOnce(new Error('Synthetic failure'));
  expect((await get(path, 'sidebar:/companies')).status).toBe(500);
});
it('does not serve a successful empty report on database failure', async () => {
  source.packages.mockRejectedValueOnce(new Error('Synthetic failure'));
  const response = await get('/api/reports/commercial/package-sales?from=2026-12-01&to=2026-12-31');
  expect(response.status).toBe(500); expect(await response.json()).toEqual({ error: 'No se pudo consultar el informe comercial.' });
});
