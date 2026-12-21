import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import ReportsPage from '@/pages/reports';
import { XeniaCommercialReportsGate } from './xenia-commercial-reports-gate';
import { CompanyCommercialPanel } from './commercial-reports';
const state = vi.hoisted(() => ({ capability: true, role: 'admin', allowed: true, identified: true, error: false }));
vi.mock('@/App', () => ({ useAuth: () => ({ user: { role: state.role }, hasPermission: () => state.allowed }) }));
vi.mock('./xenia-pms-context', () => ({
  isXeniaPmsQa: true,
  useXeniaInstallation: () => ({ data: state.identified ? { capabilities: { commercialReports: state.capability } } : undefined, isError: state.error, refetch: vi.fn() }),
}));
let client: QueryClient;
const packages = { period: { from: '2026-12-01', to: '2026-12-31' }, dateBasis: 'reservation_created', rows: [{ month: '2026-12', packageId: 'test', name: 'Paquete ficticio', sold: 2, pending: 1, cancelled: 0 }], totals: { sold: 2, pending: 1, cancelled: 0, unlinked: 0 } };
beforeEach(() => {
  Object.assign(state, { capability: true, role: 'admin', allowed: true, identified: true, error: false });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.stubGlobal('fetch', vi.fn(async (input: any) => new Response(JSON.stringify(String(input).includes('reservation-segments')
    ? { period: packages.period, total: 2, cancelled: 0, channels: [{ label: 'Directo', count: 2 }], profiles: [], groups: 0, walkIns: 0, companies: 0, passingThrough: null }
    : packages), { status: 200 })));
});
afterEach(() => { cleanup(); client.clear(); vi.unstubAllGlobals(); });
const show = (element = <ReportsPage />) => render(<QueryClientProvider client={client}>{element}</QueryClientProvider>);
it('uses the common report panels and period filters without requesting unprepared report areas', async () => {
  show(); await screen.findByText('Paquete ficticio');
  expect(screen.queryByTestId('button-area-hoteleria')).not.toBeInTheDocument();
  expect(screen.queryByTestId('button-area-administracion')).not.toBeInTheDocument();
  expect(screen.getByText(/Una venta por reserva/)).toBeInTheDocument();
  fireEvent.change(screen.getByTestId('input-date-from'), { target: { value: '2026-12-01' } });
  fireEvent.change(screen.getByTestId('input-date-to'), { target: { value: '2026-12-31' } });
  await userEvent.click(screen.getByTestId('button-apply-dates'));
  await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith('package-sales?from=2026-12-01&to=2026-12-31'))).toBe(true));
  await userEvent.click(screen.getByTestId('tab-reservation-segments'));
  await screen.findByText('Directo');
  expect(vi.mocked(fetch).mock.calls.every(([url]) => /^\/api\/reports\/commercial\/(package-sales|reservation-segments)\?/.test(String(url)))).toBe(true);
});
it.each(['capability', 'permission', 'viewer', 'loading', 'identity-error'])('does not mount report queries when access is %s', async reason => {
  if (reason === 'capability') state.capability = false;
  if (reason === 'permission') state.allowed = false;
  if (reason === 'viewer') state.role = 'xenia_viewer';
  if (reason === 'loading') state.identified = false;
  if (reason === 'identity-error') state.error = true;
  show(); expect(fetch).not.toHaveBeenCalled();
  expect(screen.queryByTestId('button-export-csv')).not.toBeInTheDocument();
});
it('hides stale values and disables exports if report permission is revoked on refresh', async () => {
  show(); await screen.findByText('Paquete ficticio');
  vi.mocked(fetch).mockResolvedValue(new Response('{}', { status: 403 }));
  await client.invalidateQueries({ queryKey: ['/api/reports/commercial/package-sales'] });
  await screen.findByRole('alert');
  expect(screen.queryByText('Paquete ficticio')).not.toBeInTheDocument();
  expect(screen.getByTestId('button-export-csv')).toBeDisabled();
  expect(screen.getByTestId('button-print')).toBeDisabled();
});
it('does not request a company summary when the property capability is absent', () => {
  state.capability = false;
  show(<XeniaCommercialReportsGate resource="sidebar:/companies" quiet><CompanyCommercialPanel company={{ id: 'synthetic' } as any} /></XeniaCommercialReportsGate>);
  expect(fetch).not.toHaveBeenCalled(); expect(screen.queryByTestId('company-commercial-summary')).not.toBeInTheDocument();
});
