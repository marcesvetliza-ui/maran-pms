import { render, screen, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { queryClient } from '@/lib/queryClient';
import { ChannexAgencyMapping } from './channex-agency-mapping';
import { OtaAgencyOriginSummary } from './ota-agency-origin';
let writes: { path: string; body: unknown }[], selected: string | null, fail: boolean;
beforeEach(() => {
  queryClient.clear(); writes = []; selected = null; fail = false;
  vi.stubGlobal('fetch', vi.fn(async (input, init) => {
    const path = String(input);
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body)); writes.push({ path, body });
      if (fail) return Response.json({ error: 'Elegí una agencia activa existente' }, { status: 409 });
      selected = body.agencyId; return Response.json({ ok: true });
    }
    return Response.json({
      channels: [{ key: 'booking', name: 'Booking.com' }, { key: 'despegar', name: 'Despegar' }],
      mappings: [{ key: 'booking', name: 'Booking.com', agencyId: selected }],
      agencies: [{ id: 'booking-agency', razonSocial: 'Booking Agency', nombreFantasia: 'Booking', isActive: 'true' }, { id: 'inactive', razonSocial: 'Inactiva', isActive: 'false' }],
    });
  }));
});
afterEach(() => { cleanup(); queryClient.clear(); vi.unstubAllGlobals(); });
function mount() { render(<QueryClientProvider client={queryClient}><ChannexAgencyMapping connectionId="connection-1" /></QueryClientProvider>); }
it('links an existing agency per channel without changing tariff or payment settings', async () => {
  mount(); const user = userEvent.setup();
  const selector = await screen.findByLabelText('Agencia de origen de Booking.com');
  expect(selector).toHaveValue(''); expect(writes).toEqual([]);
  expect(screen.queryByRole('option', { name: 'Inactiva' })).not.toBeInTheDocument();
  await user.selectOptions(selector, 'booking-agency');
  await screen.findByRole('status'); await waitFor(() => expect(selector).toHaveValue('booking-agency'));
  expect(writes).toEqual([{ path: '/api/channex/connections/connection-1/agency-mappings', body: { channel: 'Booking.com', agencyId: 'booking-agency' } }]);
  expect(screen.getByLabelText('Agencia de origen de Despegar')).toHaveValue('');
  await waitFor(() => expect(selector).toBeEnabled()); await user.selectOptions(selector, '');
  await waitFor(() => expect(writes.at(-1)?.body).toEqual({ channel: 'Booking.com', agencyId: null }));
});
it('retains the saved choice and shows the error when the server rejects the mapping', async () => {
  mount(); fail = true; const user = userEvent.setup();
  await user.selectOptions(await screen.findByLabelText('Agencia de origen de Booking.com'), 'booking-agency');
  expect(await screen.findByRole('alert')).toHaveTextContent('agencia activa');
  expect(screen.getByLabelText('Agencia de origen de Booking.com')).toHaveValue('');
});
it('shows the origin agency and explains that it does not choose the payer', () => {
  render(<OtaAgencyOriginSummary origin={{ provider: 'channex', channel: 'Booking.com', agencyId: 'booking-agency', agencyName: 'Booking' }} />);
  expect(screen.getByTestId('ota-agency-origin')).toHaveTextContent('Agencia de origen: Booking');
  expect(screen.getByTestId('ota-agency-origin')).toHaveTextContent('responsable del pago se elige al cobrar o facturar');
});
it('keeps a channel identifiable when its agency file has not been linked', () => {
  render(<OtaAgencyOriginSummary origin={{ provider: 'channex', channel: 'Despegar', agencyId: null, agencyName: null }} />);
  expect(screen.getByTestId('ota-agency-origin')).toHaveTextContent('Agencia de origen: Despegar');
  expect(screen.getByTestId('ota-agency-origin')).toHaveTextContent('falta vincular');
});
