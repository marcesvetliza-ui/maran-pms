import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@/lib/queryClient';
import { BookingCommunicationsPanel } from './booking-communications-panel';
let fetcher: ReturnType<typeof vi.fn>, data: any;
beforeEach(() => {
  queryClient.clear(); queryClient.setDefaultOptions({ queries: { retry: false }, mutations: { retry: false } });
  data = { settings: { hotelEmail: 'reservas@maran.com.ar', notifyHotel: true, notifyGuest: true, cancellationMode: 'request' },
    readiness: { ok: true }, messages: [] };
  fetcher = vi.fn(async (_input: any, init: any) => {
    if (init?.method === 'PATCH') { data.settings = JSON.parse(init.body); return Response.json({ success: true }); }
    return Response.json(data);
  }); vi.stubGlobal('fetch', fetcher);
});
afterEach(() => { cleanup(); queryClient.clear(); vi.unstubAllGlobals(); });
const mount = () => render(<QueryClientProvider client={queryClient}><BookingCommunicationsPanel /></QueryClientProvider>);
it('shows the configured destination and saves the new address without sending a test email', async () => {
  mount(); const input = await screen.findByRole('textbox'); expect(input).toHaveValue('reservas@maran.com.ar');
  await userEvent.clear(input); await userEvent.type(input, 'recepcion@synthetic.invalid');
  await userEvent.click(screen.getByRole('button', { name: 'Guardar correo y cancelaciones' }));
  await screen.findByText('Configuración guardada');
  const writes = fetcher.mock.calls.filter(([, init]) => init?.method === 'PATCH'); expect(writes).toHaveLength(1);
  expect(JSON.parse(writes[0][1].body)).toMatchObject({ hotelEmail: 'recepcion@synthetic.invalid', cancellationMode: 'request' });
  expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
});
it('shows mail failures and prevents blind retries of uncertain deliveries', async () => {
  data.readiness = { ok: false, reason: 'Correo desactivado' };
  data.messages = [{ id: 'one', reservationCode: 'TEST', event: 'received', audience: 'guest', status: 'unknown' }];
  mount(); await screen.findByText('Resultado incierto · verificar');
  expect(screen.getByRole('alert')).toHaveTextContent('Correo desactivado');
  expect(screen.queryByRole('button', { name: 'Reintentar este aviso' })).not.toBeInTheDocument();
});
it('does not show an empty successful history when the server is unavailable', async () => {
  fetcher.mockResolvedValue(Response.json({ error: 'Unavailable' }, { status: 503 })); mount();
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('No se pudo consultar'));
  expect(screen.queryByText('Todavía no hay avisos registrados.')).not.toBeInTheDocument();
});
