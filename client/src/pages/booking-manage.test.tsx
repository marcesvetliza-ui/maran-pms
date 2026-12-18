import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
vi.mock('wouter', () => ({ useRoute: () => [true, { token: 'a'.repeat(64) }] }));
import BookingManagePage from './booking-manage';
let client: QueryClient, fetcher: ReturnType<typeof vi.fn>, booking: any;
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  booking = { reservationCode: 'PRUEBA-1', guestName: 'Huésped de prueba', category: 'Ejecutiva', checkIn: '2091-01-02', checkOut: '2091-01-05',
    status: 'pending', hotelEmail: 'reservas@maran.com.ar', action: 'request', requested: false };
  fetcher = vi.fn(async (_input: any, init: any) => {
    if (init?.method === 'POST') { booking.requested = true; return Response.json({ status: 'requested' }); }
    return Response.json(booking);
  }); vi.stubGlobal('fetch', fetcher);
});
afterEach(() => { cleanup(); client.clear(); vi.unstubAllGlobals(); });
const mount = () => render(<QueryClientProvider client={client}><BookingManagePage /></QueryClientProvider>);
it('opening the private link is read only and requires reason and consent before sending a cancellation request', async () => {
  mount(); await screen.findByText('PRUEBA-1');
  expect(fetcher.mock.calls.every(([, init]) => init?.method !== 'POST')).toBe(true);
  const button = screen.getByRole('button', { name: 'Enviar solicitud de cancelación' }); expect(button).toBeDisabled();
  await userEvent.type(screen.getByRole('textbox', { name: 'Motivo' }), 'Cambio de planes');
  await userEvent.click(screen.getByRole('checkbox')); expect(button).toBeEnabled();
  expect(screen.getByRole('textbox').closest('form')!.checkValidity()).toBe(true);
  await userEvent.click(button);
  expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true);
  await screen.findByRole('status'); expect(screen.getByRole('status')).toHaveTextContent('La reserva sigue vigente');
  const sent = fetcher.mock.calls.filter(([, init]) => init?.method === 'POST'); expect(sent).toHaveLength(1);
  expect(JSON.parse(sent[0][1].body)).toEqual({ reason: 'Cambio de planes', action: 'request' });
});
it('direct cancellation is explicit and shows Cancelada only after the server confirms it', async () => {
  booking.action = 'cancel';
  fetcher.mockImplementation(async (_input: any, init: any) => {
    if (init?.method === 'POST') { booking.status = 'cancelled'; booking.action = null; return Response.json({ status: 'cancelled' }); }
    return Response.json(booking);
  }); mount(); await screen.findByText('PRUEBA-1');
  await userEvent.type(screen.getByRole('textbox'), 'Cambio de planes');
  await userEvent.click(screen.getByRole('checkbox'));
  await userEvent.click(screen.getByRole('button', { name: 'Confirmar cancelación' }));
  await screen.findByText('Cancelada'); expect(screen.queryByRole('button', { name: 'Confirmar cancelación' })).not.toBeInTheDocument();
});
it('a failed cancellation keeps the reservation active and reports the error', async () => {
  fetcher.mockImplementation(async (_input: any, init: any) => init?.method === 'POST' ? Response.json({ error: 'Actualizá antes de continuar' }, { status: 409 }) : Response.json(booking));
  mount(); await screen.findByText('PRUEBA-1');
  await userEvent.type(screen.getByRole('textbox'), 'Cambio de planes'); await userEvent.click(screen.getByRole('checkbox'));
  await userEvent.click(screen.getByRole('button', { name: 'Enviar solicitud de cancelación' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Actualizá antes de continuar'));
  expect(screen.queryByText('Cancelada')).not.toBeInTheDocument();
});
it('does not disclose a booking or offer cancellation for an invalid link', async () => {
  fetcher.mockResolvedValue(Response.json({ error: 'Enlace no disponible' }, { status: 404 })); mount();
  expect(await screen.findByRole('alert')).toHaveTextContent('Enlace no disponible');
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
});
