import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from '@/lib/queryClient';
import { BookingEngineInbox } from './booking-engine-inbox';
import AdminBookingEnginePage from '@/pages/admin-booking-engine';
import type { BookingInboxRow, BookingOriginalRequest } from '@shared/bookingEngineInbox';
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
const original: BookingOriginalRequest = {
  version: 1, guest: { firstName: 'Ana', lastName: 'Solicitud', email: 'ana@example.invalid', phone: '12345', documentType: null, documentNumber: null, nationality: 'AR' },
  stay: { checkIn: '2027-01-02', checkOut: '2027-01-05', nights: 3, adults: 2, children: 0, childrenAges: [] },
  category: { id: 'type', name: 'Ejecutiva original' }, ratePlan: { id: 'plan', name: 'Plan web' }, totalAmount: '1500.00', currency: 'ARS', notes: 'Factura a mi empresa', bedPreference: 'Matrimonial',
};
const pending: BookingInboxRow = { key: 'receipt:pending', receiptId: 'pending', reservationId: 'r-pending', reservationCode: 'RES-WEB-PENDING', receivedAt: '2026-12-03T12:00:00Z', status: 'pending', classification: 'pending', firstName: 'Ana', lastName: 'Solicitud', email: 'ana@example.invalid', phone: '12345', checkIn: '2027-01-02', checkOut: '2027-01-05', nights: 3, numberOfGuests: 2, roomId: 'room-1', roomNumber: '201', roomTypeId: 'type', categoryName: 'Premium actual', requestedCategoryName: 'Ejecutiva original', totalAmount: '1800.00', receivedAmount: '1500.00', currency: 'ARS', hasOriginal: true };
let rows: BookingInboxRow[], writes: { path: string; body: any }[], reads: string[], fail: boolean;
beforeEach(() => {
  queryClient.clear(); writes = []; reads = []; fail = false;
  rows = [pending, { ...pending, key: 'receipt:assigned', receiptId: 'assigned', reservationId: 'r-assigned', reservationCode: 'RES-WEB-ASSIGNED', firstName: 'Asignada', status: 'confirmed', classification: 'assigned' }, { ...pending, key: 'reservation:cancelled', receiptId: null, reservationId: 'cancelled', reservationCode: 'RES-OLD-CANCELLED', firstName: 'Cancelada', status: 'cancelled', classification: 'cancelled', hasOriginal: false, receivedAmount: null }];
  vi.stubGlobal('fetch', vi.fn(async (input, init) => {
    const url = new URL(String(input), 'http://local'), path = url.pathname;
    if (init?.method && init.method !== 'GET') {
      const body = JSON.parse(String(init.body)); writes.push({ path, body });
      rows = rows.map(row => row.reservationId === 'r-pending' ? { ...row, classification: 'assigned', status: 'confirmed', roomId: body.roomId, roomNumber: '202' } : row);
      return Response.json({ success: true });
    }
    reads.push(String(input));
    if (path === '/api/admin/booking-engine/config') return Response.json({ salesEnabled: true, roomTypes: [], ratePlans: [] });
    if (path === '/api/admin/booking-engine/reservations') return Response.json(rows.filter(row => row.classification === 'pending'));
    if (path === '/api/admin/booking-engine/available-rooms') return Response.json([{ id: 'room-1', roomNumber: '201', roomTypeId: 'type', roomTypeName: 'Ejecutiva' }, { id: 'room-2', roomNumber: '202', roomTypeId: 'type', roomTypeName: 'Ejecutiva' }]);
    if (path === '/api/admin/booking-engine/inbox') {
      if (fail) return Response.json({ error: 'Unavailable' }, { status: 503 });
      const view = url.searchParams.get('view'), items = rows.filter(row => view === 'all' || !view || row.classification === view);
      return Response.json({ items, counts: { all: rows.length, pending: rows.filter(row => row.classification === 'pending').length, assigned: rows.filter(row => row.classification === 'assigned').length, cancelled: rows.filter(row => row.classification === 'cancelled').length }, total: items.length, page: Number(url.searchParams.get('page') || 1), pageSize: 25 });
    }
    const selected = rows.find(row => row.key === decodeURIComponent(path.split('/').at(-1)!));
    return Response.json({ reservation: selected, original: selected?.hasOriginal ? original : null, current: { guestName: 'Titular actual en PMS', email: 'actual@example.invalid', phone: null, notes: 'Observación actual', bedPreference: 'Twin' }, history: [{ id: 1, occurredAt: '2026-12-03T12:00:00Z', actor: 'Recepción', type: 'booking_engine', description: 'Asignación confirmada en PMS' }] });
  }));
});
afterEach(() => { cleanup(); queryClient.clear(); vi.unstubAllGlobals(); });
function mount(onAssign = vi.fn()) { render(<QueryClientProvider client={queryClient}><BookingEngineInbox onAssign={onAssign} /></QueryClientProvider>); return onAssign; }

it('defaults to all received bookings and retains assigned and cancelled rows with safe actions', async () => {
  const assign = mount(); await screen.findByText('RES-WEB-ASSIGNED');
  expect(screen.getByText('RES-OLD-CANCELLED')).toBeInTheDocument();
  expect(screen.getByTestId('booking-inbox-view-all')).toHaveAttribute('aria-pressed', 'true');
  expect(within(screen.getByTestId('row-web-res-r-assigned')).getByRole('link', { name: 'Abrir en PMS' })).toHaveAttribute('href', '/reservations?view=r-assigned&returnTo=%2Fadmin%2Fbooking-engine');
  expect(within(screen.getByTestId('row-web-res-cancelled')).queryByRole('button', { name: 'Asignar' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByTestId('btn-assign-r-pending'));
  expect(assign).toHaveBeenCalledWith(expect.objectContaining({ reservationId: 'r-pending', receivedAmount: '1500.00' }));
  expect(writes).toEqual([]);
});
it('shows original request data separately from the PMS and keeps read-only details', async () => {
  mount(); const user = userEvent.setup(); await user.click(within(await screen.findByTestId('row-web-res-r-pending')).getByRole('button', { name: 'Ver detalle' }));
  const dialog = await screen.findByRole('dialog');
  const request = await within(dialog).findByRole('region', { name: 'Solicitud original' });
  expect(request).toHaveTextContent('Ejecutiva original'); expect(request).toHaveTextContent('1.500,00'); expect(request).toHaveTextContent('Factura a mi empresa');
  expect(within(dialog).getByRole('region', { name: 'Datos actuales en PMS' })).toHaveTextContent('Titular actual en PMS');
  expect(within(dialog).getByRole('region', { name: 'Datos actuales en PMS' })).toHaveTextContent('1.800,00');
  expect(within(dialog).getByRole('region', { name: 'Historial de la reserva' })).toHaveTextContent('Asignación confirmada');
  expect(writes).toEqual([]);
});
it('does not pretend that current data is the original request for legacy bookings', async () => {
  mount(); await userEvent.click(within(await screen.findByTestId('row-web-res-cancelled')).getByRole('button', { name: 'Ver detalle' }));
  const dialog = await screen.findByRole('dialog');
  expect(await within(dialog).findByText(/anterior al guardado de solicitudes originales/)).toBeInTheDocument();
  expect(within(dialog).queryByRole('button', { name: 'Asignar habitación' })).not.toBeInTheDocument();
  expect(writes).toEqual([]);
});
it('submits search and stay dates explicitly and rejects inverted date ranges locally', async () => {
  mount(); await screen.findByText('RES-WEB-ASSIGNED'); const user = userEvent.setup();
  await user.type(screen.getByLabelText('Buscar reserva del motor'), 'Ana');
  await user.selectOptions(screen.getByLabelText('Tipo de fecha del motor'), 'stay');
  fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2027-01-05' } });
  fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2027-01-02' } });
  expect(screen.getByRole('button', { name: 'Aplicar filtros' })).toBeDisabled(); expect(reads).toHaveLength(1);
  fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2027-01-01' } });
  expect(screen.getByRole('button', { name: 'Aplicar filtros' })).toBeEnabled();
  fireEvent.submit(screen.getByRole('button', { name: 'Aplicar filtros' }).closest('form')!);
  await waitFor(() => expect(reads.at(-1)).toContain('search=Ana&dateType=stay&from=2027-01-01&to=2027-01-02'));
  await user.click(screen.getByTestId('booking-inbox-view-cancelled'));
  await waitFor(() => expect(reads.at(-1)).toContain('view=cancelled&page=1'));
  expect(writes).toEqual([]);
});
it('distinguishes an unavailable service from an empty inbox', async () => {
  fail = true; mount(); expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo consultar la bandeja');
  expect(screen.queryByText('No hay reservas en esta vista.')).not.toBeInTheDocument();
});
it('assigns through the existing dialog and keeps the processed booking visible in All', async () => {
  render(<QueryClientProvider client={queryClient}><AdminBookingEnginePage /></QueryClientProvider>);
  await userEvent.click(await screen.findByTestId('btn-assign-r-pending'));
  await userEvent.click(screen.getByTestId('select-room-assign'));
  await userEvent.click(await screen.findByTestId('option-room-room-2'));
  await userEvent.click(screen.getByTestId('btn-confirm-assign'));
  await waitFor(() => expect(writes).toEqual([{ path: '/api/admin/booking-engine/reservations/r-pending/assign', body: { roomId: 'room-2' } }]));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  await waitFor(() => expect(within(screen.getByTestId('row-web-res-r-pending')).getByText('Confirmada')).toBeInTheDocument());
  expect(screen.getByText('RES-WEB-PENDING')).toBeInTheDocument();
});
