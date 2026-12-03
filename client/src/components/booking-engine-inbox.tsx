import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'wouter';
import { apiRequest } from '@/lib/queryClient';
import { fmtMoney } from '@/lib/utils';
import { formatHotelDateTime } from '@/lib/hotelTime';
import { formatDisplayDate } from '@shared/date-display';
import type { BookingInboxView, BookingInboxRow, BookingInboxPage, BookingInboxDetail } from '@shared/bookingEngineInbox';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Badge } from './ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from './ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';

const views: { value: BookingInboxView; label: string }[] = [
  { value: 'all', label: 'Todas' }, { value: 'pending', label: 'Pendientes de asignación' },
  { value: 'assigned', label: 'Asignadas' }, { value: 'cancelled', label: 'Canceladas' },
];
const statusNames: Record<string, string> = { pending: 'Pendiente de asignación', tentative: 'Tentativa', confirmed: 'Confirmada', web_checkin: 'Pre check-in', checked_in: 'Alojada', checked_out: 'Finalizada', cancelled: 'Cancelada', no_show: 'No se presentó', unlinked: 'Sin reserva vinculada' };
function amount(value: string | null, currency: string) { return value === null ? 'No informado' : `${currency} ${fmtMoney(value)}`; }
function pmsLink(row: BookingInboxRow) { return `/reservations?view=${encodeURIComponent(row.reservationId!)}&returnTo=%2Fadmin%2Fbooking-engine`; }

export function BookingEngineInbox({ onAssign }: { onAssign: (row: BookingInboxRow) => void }) {
  const [view, setView] = useState<BookingInboxView>('all'), [page, setPage] = useState(1);
  const blank = { search: '', dateType: 'received', from: '', to: '' };
  const [draft, setDraft] = useState(blank), [filters, setFilters] = useState(blank), [selected, setSelected] = useState<string | null>(null);
  const query = useQuery<BookingInboxPage>({
    queryKey: ['booking-engine-inbox', view, page, filters], refetchInterval: 30000, retry: false,
    queryFn: async () => {
      const params = new URLSearchParams({ view, page: String(page), search: filters.search, dateType: filters.dateType });
      if (filters.from) params.set('from', filters.from); if (filters.to) params.set('to', filters.to);
      const data = await (await apiRequest('GET', `/api/admin/booking-engine/inbox?${params}`)).json();
      if (!data?.counts || !Array.isArray(data.items)) throw new Error('La bandeja no devolvió una respuesta válida.');
      return data;
    },
  });
  const detail = useQuery<BookingInboxDetail>({ queryKey: ['booking-engine-inbox-detail', selected], enabled: !!selected, staleTime: 0,
    queryFn: async () => (await apiRequest('GET', `/api/admin/booking-engine/inbox/${encodeURIComponent(selected!)}`)).json(),
  });
  const invalidDates = !!draft.from && !!draft.to && draft.from > draft.to;
  const assign = (row: BookingInboxRow) => { setSelected(null); onAssign(row); };
  const row = detail.data?.reservation, original = detail.data?.original;
  return <section className="min-w-0 space-y-4" aria-label="Bandeja del motor de reservas">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-lg font-semibold">Reservas recibidas</h2><p className="text-sm text-muted-foreground">Consultá todas las reservas del motor. Las asignadas y canceladas permanecen en esta bandeja.</p></div>
      <Button variant="outline" size="sm" onClick={() => query.refetch()} disabled={query.isFetching} data-testid="btn-refresh-web-reservations">Actualizar bandeja</Button>
    </div>
    <div className="rounded-lg border bg-card p-4 space-y-4">
      <div className="flex flex-wrap gap-2" aria-label="Estados de reservas recibidas">
        {views.map(option => <Button key={option.value} size="sm" variant={view === option.value ? 'default' : 'outline'} aria-pressed={view === option.value}
          data-testid={`booking-inbox-view-${option.value}`} onClick={() => { setView(option.value); setPage(1); }}>
          {option.label} ({query.isLoading ? '…' : query.data?.counts[option.value] ?? '—'})
        </Button>)}
      </div>
      <form className="grid gap-3 md:grid-cols-4" onSubmit={event => { event.preventDefault(); if (!invalidDates) { setFilters(draft); setPage(1); } }}>
        <label className="text-sm">Buscar reserva<Input aria-label="Buscar reserva del motor" placeholder="Huésped, código o email" value={draft.search} maxLength={120} onChange={event => setDraft({ ...draft, search: event.target.value })} /></label>
        <label className="text-sm">Fechas de<select aria-label="Tipo de fecha del motor" className="mt-1 w-full rounded-md border bg-background p-2" value={draft.dateType} onChange={event => setDraft({ ...draft, dateType: event.target.value })}><option value="received">Recepción de la reserva</option><option value="stay">Estadía</option></select></label>
        <label className="text-sm">Desde<Input aria-label="Desde" type="date" value={draft.from} onChange={event => setDraft({ ...draft, from: event.target.value })} /></label>
        <label className="text-sm">Hasta<Input aria-label="Hasta" type="date" value={draft.to} onChange={event => setDraft({ ...draft, to: event.target.value })} /></label>
        {invalidDates && <p role="alert" className="text-sm text-destructive md:col-span-4">La fecha desde debe ser anterior o igual a la fecha hasta.</p>}
        <div className="flex flex-wrap gap-2 md:col-span-4"><Button size="sm" type="submit" disabled={invalidDates}>Aplicar filtros</Button><Button size="sm" type="button" variant="ghost" onClick={() => { setDraft(blank); setFilters(blank); setPage(1); }}>Limpiar filtros</Button></div>
      </form>
    </div>
    {query.error ? <div role="alert" className="rounded-lg border p-4">No se pudo consultar la bandeja. Volvé a actualizarla.</div> : query.isLoading ? <p>Consultando reservas recibidas…</p> : query.data && <>
      <p className="text-sm text-muted-foreground">{query.data.total} reservas · Página {query.data.page} · Los contadores respetan los filtros aplicados.</p>
      {query.data.items.length ? <div className="min-w-0 rounded-lg border overflow-x-auto"><Table aria-label="Reservas recibidas desde el motor">
        <TableHeader><TableRow><TableHead>Huésped / referencia</TableHead><TableHead>Estadía y huéspedes</TableHead><TableHead>Categoría solicitada</TableHead><TableHead>Habitación</TableHead><TableHead>Importe recibido</TableHead><TableHead>Estado</TableHead><TableHead>Acciones</TableHead></TableRow></TableHeader>
        <TableBody>{query.data.items.map(item => <TableRow key={item.key} data-testid={`row-web-res-${item.reservationId || item.receiptId}`}>
          <TableCell><p className="font-medium">{item.firstName} {item.lastName}</p><p className="text-xs text-muted-foreground">{item.reservationCode}</p><p className="text-xs text-muted-foreground">Recibida: {formatHotelDateTime(item.receivedAt)}</p></TableCell>
          <TableCell><p className="whitespace-nowrap">{formatDisplayDate(item.checkIn)} → {formatDisplayDate(item.checkOut)}</p><p className="text-xs text-muted-foreground">{item.nights} noche(s) · {item.numberOfGuests} huéspedes</p></TableCell>
          <TableCell>{item.requestedCategoryName || item.categoryName || 'No informada'}{!item.hasOriginal && <p className="text-xs text-muted-foreground">Categoría actual en PMS</p>}</TableCell>
          <TableCell>{item.roomNumber ? `${item.classification === 'pending' ? 'Preasignada: ' : ''}${item.roomNumber}` : 'Sin asignar'}</TableCell>
          <TableCell className="whitespace-nowrap">{amount(item.receivedAmount ?? item.totalAmount, item.currency)}{!item.hasOriginal && <p className="text-xs text-muted-foreground">Importe actual en PMS</p>}</TableCell>
          <TableCell><Badge variant={item.classification === 'cancelled' ? 'destructive' : 'outline'}>{statusNames[item.status] || item.status}</Badge></TableCell>
          <TableCell><div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => setSelected(item.key)}>Ver detalle</Button>
            {item.classification === 'pending' && item.reservationId ? <Button size="sm" data-testid={`btn-assign-${item.reservationId}`} onClick={() => assign(item)}>Asignar</Button> : item.reservationId && <Button size="sm" variant="outline" asChild><Link href={pmsLink(item)}>Abrir en PMS</Link></Button>}
          </div></TableCell>
        </TableRow>)}</TableBody>
      </Table></div> : <p className="rounded-lg border p-8 text-center text-muted-foreground">No hay reservas en esta vista.</p>}
      <div className="flex items-center justify-end gap-2"><Button size="sm" variant="outline" disabled={page <= 1 || query.isFetching} onClick={() => setPage(value => value - 1)}>Anterior</Button><Button size="sm" variant="outline" disabled={page * query.data.pageSize >= query.data.total || query.isFetching} onClick={() => setPage(value => value + 1)}>Siguiente</Button></div>
    </>}
    <Dialog open={!!selected} onOpenChange={open => { if (!open) setSelected(null); }}><DialogContent className="max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
      <DialogHeader><DialogTitle>Detalle de reserva del motor{row ? ` — ${row.reservationCode}` : ''}</DialogTitle><DialogDescription>Solicitud recibida y estado actual de la reserva en el PMS.</DialogDescription></DialogHeader>
      <div className="min-h-0 overflow-y-auto space-y-5 pr-1 text-sm">
        {detail.isLoading ? <p>Consultando detalle…</p> : detail.error ? <p role="alert">No se pudo consultar el detalle. Cerrá y volvé a abrir la reserva.</p> : detail.data && row && <>
          <p>Recibida: {formatHotelDateTime(row.receivedAt)} · <strong>{statusNames[row.status] || row.status}</strong></p>
          <section aria-label="Solicitud original" className="rounded-lg border p-4 space-y-2"><h3 className="font-semibold">Solicitud original</h3>
            {original ? <><p className="font-medium">{original.guest.firstName} {original.guest.lastName}</p><p className="break-words">{original.guest.email}{original.guest.phone ? ` · ${original.guest.phone}` : ''}</p>
              {original.guest.documentNumber && <p>{original.guest.documentType || 'Documento'}: {original.guest.documentNumber}</p>}
              <p>{formatDisplayDate(original.stay.checkIn)} → {formatDisplayDate(original.stay.checkOut)} · {original.stay.nights} noche(s)</p>
              <p>{original.stay.adults} adulto(s) · {original.stay.children} niño(s){original.stay.childrenAges.length ? ` · Edades: ${original.stay.childrenAges.join(', ')}` : ''}</p>
              <p>Categoría solicitada: {original.category.name}</p><p>Plan: {original.ratePlan.name || 'Plan registrado en la solicitud'}</p><p className="font-medium">Total de la solicitud: {amount(original.totalAmount, original.currency)}</p>
              {original.bedPreference && <p className="whitespace-pre-wrap break-words">Pedido de camas: {original.bedPreference}</p>}{original.notes && <p className="whitespace-pre-wrap break-words">Observaciones: {original.notes}</p>}
            </> : <p className="text-muted-foreground">Esta reserva es anterior al guardado de solicitudes originales. Se muestran los datos que conserva el PMS, sin reconstruir información faltante.</p>}
          </section>
          <section aria-label="Datos actuales en PMS" className="rounded-lg border p-4 space-y-2"><h3 className="font-semibold">Datos actuales en PMS</h3>
            {detail.data.current ? <><p>{detail.data.current.guestName}</p><p className="break-words">{detail.data.current.email || 'Sin email'}{detail.data.current.phone ? ` · ${detail.data.current.phone}` : ''}</p>
              <p>{formatDisplayDate(row.checkIn)} → {formatDisplayDate(row.checkOut)} · {row.nights} noche(s) · {row.numberOfGuests} huéspedes</p><p>{row.categoryName} · {row.classification === 'pending' ? 'Habitación provisional' : 'Habitación'}: {row.roomNumber || 'Sin asignar'}</p>
              <p>Total actual: {amount(row.totalAmount, row.currency)}</p>{detail.data.current.bedPreference && <p className="whitespace-pre-wrap break-words">Pedido de camas: {detail.data.current.bedPreference}</p>}{detail.data.current.notes && <p className="whitespace-pre-wrap break-words">Observaciones actuales: {detail.data.current.notes}</p>}
            </> : <p>No hay una reserva vinculada actualmente. La solicitud original sigue conservada.</p>}
          </section>
          <section aria-label="Historial de la reserva" className="space-y-3"><h3 className="font-semibold">Historial{detail.data.history.length === 100 ? ' · Últimos 100 movimientos' : ''}</h3>
            {detail.data.history.length ? <ol className="space-y-3">{detail.data.history.map(event => <li key={event.id} className="rounded border p-3"><p className="text-xs text-muted-foreground">{formatHotelDateTime(event.occurredAt)} · {event.actor}</p><p className="whitespace-pre-wrap break-words">{event.description}</p></li>)}</ol> : <p className="text-muted-foreground">No hay movimientos disponibles en el historial.</p>}
          </section>
        </>}
      </div>
      <DialogFooter className="flex-wrap gap-2"><Button variant="outline" onClick={() => setSelected(null)}>Cerrar detalle</Button>{row?.reservationId && <Button variant="outline" asChild><Link href={pmsLink(row)}>Abrir reserva en PMS</Link></Button>}{row?.classification === 'pending' && row.reservationId && <Button onClick={() => assign(row)}>Asignar habitación</Button>}</DialogFooter>
    </DialogContent></Dialog>
  </section>;
}
