import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@/lib/queryClient';
const notices = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@/App', () => ({ useAuth: () => ({ user: { id: 'operator', role: 'reception', fullName: 'Recepción de prueba' }, hasPermission: () => true }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: notices.toast, toasts: [] }) }));
vi.mock('@/components/PrefacturaDialog', () => ({ PrefacturaDialog: () => null }));
import { ReservationDetailModal } from './planning-reservation-detail';
let reservation: any, fetcher: ReturnType<typeof vi.fn>;
beforeEach(() => {
  queryClient.clear(); queryClient.setDefaultOptions({ queries: { retry: false }, mutations: { retry: false } });
  reservation = { id: 'native-cancel', source: 'web', status: 'pending', reservationCode: 'WEB-PRUEBA',
    checkInDate: '2091-01-02', checkOutDate: '2091-01-05', nights: 3, totalRoomAmount: '1500', finalRatePerNight: '500',
    numberOfGuests: 2, guestId: 'guest', roomId: 'room', guest: { id: 'guest', firstName: 'Lucía', lastName: 'Prueba' },
    room: { id: 'room', roomNumber: '501', status: 'available', roomType: { name: 'Ejecutiva' } } };
  fetcher = vi.fn(async (input: any, init: any) => {
    if (String(input) === '/api/reservations/native-cancel') return Response.json(reservation);
    if (String(input) === '/api/reservations/native-cancel/cancel' && init?.method === 'POST') {
      reservation = { ...reservation, status: 'cancelled' }; return Response.json({ success: true });
    }
    return Response.json([]);
  }); vi.stubGlobal('fetch', fetcher);
});
afterEach(() => { cleanup(); queryClient.clear(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
function Parent() {
  const [open, setOpen] = useState(true);
  return <ReservationDetailModal open={open} onOpenChange={setOpen} reservationId="native-cancel" onNavigate={vi.fn()} />;
}
it.each(['pending', 'confirmed'])('opens the real cancellation dialog for a native %s booking and submits the reason once', async status => {
  reservation.status = status;
  render(<QueryClientProvider client={queryClient}><Parent /></QueryClientProvider>);
  await userEvent.click(await screen.findByTestId('button-cancel-from-detail'));
  const confirm = await screen.findByTestId('button-confirm-cancel'); expect(confirm).toBeDisabled();
  await userEvent.type(screen.getByTestId('input-cancel-reason'), 'Cancelación solicitada de prueba');
  await userEvent.click(confirm);
  await waitFor(() => expect(notices.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Reserva anulada' })));
  const calls = fetcher.mock.calls.filter(([path, init]) => String(path).endsWith('/cancel') && init?.method === 'POST');
  expect(calls).toHaveLength(1); expect(JSON.parse(calls[0][1].body).reason).toBe('Cancelación solicitada de prueba');
  await waitFor(() => expect(screen.queryByTestId('button-confirm-cancel')).not.toBeInTheDocument());
});
it.each([
  { body: { error: 'Permiso de anulación no disponible' }, expected: 'Permiso de anulación no disponible' },
  { body: { message: 'No autorizado para esta acción' }, expected: 'Tu usuario no tiene el permiso de Reservas necesario para anular' },
])('keeps a failed cancellation visible in the dialog for the API response $body', async ({ body, expected }) => {
  fetcher.mockImplementation(async (input: any, init: any) => String(input).endsWith('/cancel') && init?.method === 'POST'
    ? Response.json(body, { status: 403 })
    : Response.json(String(input) === '/api/reservations/native-cancel' ? reservation : []));
  render(<QueryClientProvider client={queryClient}><Parent /></QueryClientProvider>);
  await userEvent.click(await screen.findByTestId('button-cancel-from-detail'));
  await userEvent.type(await screen.findByTestId('input-cancel-reason'), 'Cancelación de prueba');
  await userEvent.click(screen.getByTestId('button-confirm-cancel'));
  expect(await screen.findByRole('alert')).toHaveTextContent(expected);
  expect(screen.getByRole('alert')).toHaveTextContent('No se pudo confirmar la anulación');
  expect(screen.getByTestId('input-cancel-reason')).toHaveValue('Cancelación de prueba');
});
