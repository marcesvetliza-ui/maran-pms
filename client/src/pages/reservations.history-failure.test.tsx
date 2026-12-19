import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { queryClient } from '@/lib/queryClient';
vi.mock('@/App', () => ({ useAuth: () => ({ user: { id: 'fixture', role: 'reception' }, hasPermission: () => false }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn(), toasts: [], dismiss: vi.fn() }) }));
import { ReservationDetailDialog } from './reservations';

const reservation = { id: 'history-fixture', status: 'confirmed', reservationCode: 'HISTORY-TEST',
  checkInDate: '2095-01-20', checkOutDate: '2095-01-21', nights: 1, totalRoomAmount: '50000', numberOfGuests: 1,
  guest: { id: 'guest', firstName: 'Historial', lastName: 'Ficticio' },
  room: { id: 'room', roomNumber: '201', roomType: { name: 'Doble' } } };
let history: () => Response;
beforeEach(() => {
  queryClient.clear();
  queryClient.setDefaultOptions({ queries: { retry: false } });
  history = () => Response.json([]);
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path.endsWith('/changelog')) return history();
    if (path === '/api/reservations/' + reservation.id) return Response.json(reservation);
    if (path.endsWith('/billing/config')) return Response.json({});
    return Response.json([]);
  }));
});
afterEach(() => { cleanup(); queryClient.clear(); vi.unstubAllGlobals(); });
async function openHistory() {
  render(<QueryClientProvider client={queryClient}><ReservationDetailDialog reservation={reservation as any} open
    onOpenChange={vi.fn()} onCancel={vi.fn()} currentUserRole="reception" /></QueryClientProvider>);
  await userEvent.click(await screen.findByTestId('tab-historial'));
}
it.each([429, 503])('keeps the reservation usable and retries a failed history read (HTTP %s)', async status => {
  history = () => Response.json({ error: 'Consulta no disponible' }, { status });
  await openHistory();
  await screen.findByTestId('reservation-history-error');
  expect(screen.queryByText('Sin cambios registrados aún.')).not.toBeInTheDocument();
  await userEvent.click(screen.getByTestId('tab-folio'));
  expect(screen.getByTestId('tab-folio')).toHaveAttribute('data-state', 'active');
  await userEvent.click(screen.getByTestId('tab-historial'));
  history = () => Response.json([{ id: 'change', fecha: '2026-12-19T01:00:00Z', tipo: 'estado', operador: 'Prueba', descripcion: 'Cambio conservado' }]);
  await userEvent.click(screen.getByRole('button', { name: 'Reintentar historial' }));
  await screen.findByText('Cambio conservado');
  await waitFor(() => expect(screen.queryByTestId('reservation-history-error')).not.toBeInTheDocument());
  expect((fetch as ReturnType<typeof vi.fn>).mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
});
it('shows a format failure instead of treating an object as an empty or valid history', async () => {
  history = () => Response.json({ unexpected: 'object' });
  await openHistory();
  await screen.findByTestId('reservation-history-error');
  expect(screen.queryByText('Sin cambios registrados aún.')).not.toBeInTheDocument();
});
it('shows an empty history only after a successful empty response', async () => {
  await openHistory();
  await screen.findByText('Sin cambios registrados aún.');
  expect(screen.queryByTestId('reservation-history-error')).not.toBeInTheDocument();
});

