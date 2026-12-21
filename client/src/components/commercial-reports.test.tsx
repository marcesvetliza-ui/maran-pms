import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ReportsPage from '@/pages/reports';
import { CompanyCommercialPanel } from './commercial-reports';
vi.mock('@/App', () => ({ useAuth: () => ({ user: { role: 'admin' }, hasPermission: () => true }) }));

let client: QueryClient, failed: boolean;
const packages = { period: { from: '2026-12-01', to: '2026-12-31' }, dateBasis: 'reservation_created', rows: [{ month: '2026-12', packageId: 'pkg', name: 'Synthetic holiday package', sold: 7, pending: 2, cancelled: 1 }], totals: { sold: 7, pending: 2, cancelled: 1, unlinked: 3 } };
const summary = { reservationCount: 8, cancelledCount: 1, latestCreatedDate: '2026-12-18', billing: [{ environment: 'homologacion', invoices: 347000, debitNotes: 0, creditNotes: 347000, net: 0, documents: 2 }] };
const segments = { period: packages.period, total: 4, cancelled: 1, channels: [{ label: 'OTAs', count: 4 }], profiles: [{ label: 'Placer', count: 4 }], groups: 2, walkIns: 1, companies: 3, passingThrough: null };
beforeEach(() => {
  failed = false; client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.stubGlobal('fetch', vi.fn(async (input: any) => {
    const url = String(input);
    if (failed) return new Response(JSON.stringify({ error: 'Synthetic failure' }), { status: 500 });
    return new Response(JSON.stringify(url.includes('/commercial-summary') ? summary : url.includes('/package-sales?') ? packages : url.includes('/reservation-segments?') ? segments : []), { status: 200 });
  }));
});
afterEach(() => { cleanup(); client.clear(); vi.unstubAllGlobals(); });
const show = (node: React.ReactNode) => render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
it('uses report date filters for package sales and keeps cancelled and unlinked records visible separately', async () => {
  show(<ReportsPage />); const user = userEvent.setup();
  await user.click(screen.getByTestId('button-area-comercial'));
  const label = await screen.findByText('Synthetic holiday package');
  expect(within(label.closest('tr')!).getByText('7')).toBeInTheDocument();
  expect(screen.getByText(/Hay 3 reservas/)).toBeInTheDocument();
  expect(screen.getByText(/Período por creación de la reserva/)).toBeInTheDocument();
  expect(vi.mocked(fetch).mock.calls.some(([url]) => /\/package-sales\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}/.test(String(url)))).toBe(true);
  fireEvent.change(screen.getByTestId('input-date-from'), { target: { value: '2026-12-01' } });
  fireEvent.change(screen.getByTestId('input-date-to'), { target: { value: '2026-12-31' } });
  await user.click(screen.getByTestId('button-apply-dates'));
  await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/reports/commercial/package-sales?from=2026-12-01&to=2026-12-31', { credentials: 'include' }));
  failed = true; await client.invalidateQueries({ queryKey: ['/api/reports/commercial/package-sales'] });
  await screen.findByRole('alert'); expect(screen.queryByText('Synthetic holiday package')).not.toBeInTheDocument();
  expect(screen.getByTestId('button-export-csv')).toBeDisabled();
  expect(screen.getByTestId('button-print')).toBeDisabled();
  failed = false; await user.click(screen.getByRole('button', { name: 'Reintentar consulta' }));
  await screen.findByText('Synthetic holiday package');
});
it('exports the displayed package totals with the applied creation period', async () => {
  const blobs: Blob[] = [];
  URL.createObjectURL = vi.fn((blob: Blob) => { blobs.push(blob); return 'blob:synthetic'; });
  URL.revokeObjectURL = vi.fn();
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    show(<ReportsPage />); const user = userEvent.setup();
    await user.click(screen.getByTestId('button-area-comercial')); await screen.findByText('Synthetic holiday package');
    await user.click(screen.getByTestId('button-export-csv'));
    expect(blobs).toHaveLength(1);
    const csv = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsText(blobs[0]); });
    expect(csv).toContain('Mes de creación'); expect(csv).toContain('"Synthetic holiday package","7","2","1","3"');
    expect(click).toHaveBeenCalledOnce();
  } finally { click.mockRestore(); }
});
it('labels current profile separately from trip purpose and does not invent a zero for de paso', async () => {
  show(<ReportsPage />); const user = userEvent.setup();
  await user.click(screen.getByTestId('button-area-comercial')); await user.click(screen.getByTestId('tab-reservation-segments'));
  await screen.findByText('Perfil actual del huésped');
  expect(screen.getByText(/De paso: sin dato específico registrado/)).toBeInTheDocument();
  expect(screen.getByText(/sus totales no se suman entre sí/)).toBeInTheDocument();
  expect(screen.getByText(/No representa un motivo de viaje declarado/)).toBeInTheDocument();
});
it('shows company contacts, latest creation date and net billing with its environment; hides cached figures on error', async () => {
  show(<CompanyCommercialPanel company={{ id: 'a', contactName: 'Synthetic contact', contactEmail: 'synthetic@example.test', contactPhone: 'test-phone' } as any} />);
  await screen.findByText('18/12/2026');
  expect(screen.getByText('synthetic@example.test')).toBeInTheDocument();
  expect(screen.getByText(/Homologación:.*0,00/)).toBeInTheDocument();
  expect(screen.getByText(/No es cobro ni saldo de cuenta corriente/)).toBeInTheDocument();
  failed = true; await client.invalidateQueries({ queryKey: ['/api/companies', 'a', 'commercial-summary'] });
  await screen.findByRole('alert'); expect(screen.queryByText('18/12/2026')).not.toBeInTheDocument();
  expect(screen.queryByText(/Homologación:/)).not.toBeInTheDocument();
});
