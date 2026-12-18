import { useEffect, useState } from 'react';
import { useRoute } from 'wouter';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';

const states: Record<string, string> = { pending: 'Pendiente de confirmación', confirmed: 'Confirmada', cancelled: 'Cancelada',
  tentative: 'Pendiente de confirmación', web_checkin: 'Confirmada', checked_in: 'Estadía en curso', checked_out: 'Estadía finalizada', no_show: 'No presentada' };
export default function BookingManagePage() {
  const [, params] = useRoute('/reservar/gestionar/:token');
  const token = params?.token || '', path = `/api/public/booking/manage/${encodeURIComponent(token)}`;
  const queryClient = useQueryClient(), [reason, setReason] = useState(''), [accepted, setAccepted] = useState(false);
  useEffect(() => {
    const meta = document.createElement('meta'); meta.name = 'referrer'; meta.content = 'no-referrer'; document.head.append(meta);
    const robots = document.createElement('meta'); robots.name = 'robots'; robots.content = 'noindex,nofollow'; document.head.append(robots);
    return () => { meta.remove(); robots.remove(); };
  }, []);
  const booking = useQuery<any>({ queryKey: [path], retry: false, queryFn: async () => {
    const response = await fetch(path, { cache: 'no-store', referrerPolicy: 'no-referrer' }), body = await response.json();
    if (!response.ok) throw new Error(body.error || 'No se pudo consultar la reserva'); return body;
  } });
  const mutation = useMutation({ mutationFn: async () => {
    const response = await fetch(`${path}/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, referrerPolicy: 'no-referrer',
      body: JSON.stringify({ reason, action: booking.data.action }) });
    const body = await response.json(); if (!response.ok) throw new Error(body.error || 'No se pudo procesar la acción'); return body;
  }, onSettled: () => { void queryClient.invalidateQueries({ queryKey: [path] }); setAccepted(false); } });
  const b = booking.data, direct = b?.action === 'cancel';
  const submitCancellation = () => {
    if (accepted && reason.trim().length >= 3 && !mutation.isPending && !booking.isFetching) mutation.mutate();
  };
  const fmt = (date: string) => date.split('-').reverse().join('/');
  return <main className="max-w-xl mx-auto p-6 space-y-5">
    <h1 className="text-2xl font-bold">Maran · Tu reserva</h1>
    {booking.isLoading && <p>Consultando reserva…</p>}
    {booking.isError && <p role="alert">{booking.error.message}</p>}
    {b && <>
      <div className="rounded-xl border p-5 space-y-2">
        <h2 className="text-xl font-semibold">{b.reservationCode}</h2><p>{b.guestName} · {b.category}</p>
        <p>{fmt(b.checkIn)} al {fmt(b.checkOut)}</p><p>Estado: <strong>{states[b.status] || 'Consultar a Reservas'}</strong></p>
      </div>
      {(b.requested || mutation.data?.status === 'requested') && b.status !== 'cancelled'
        ? <p role="status">Recibimos tu solicitud de cancelación. La reserva sigue vigente hasta que Reservas confirme la cancelación.</p>
        : b.action && b.status !== 'cancelled' && <form className="space-y-4" onSubmit={event => { event.preventDefault(); submitCancellation(); }}>
          <h2 className="font-semibold">{direct ? 'Cancelar reserva' : 'Solicitar cancelación'}</h2>
          <p>{direct ? 'Esta acción cancela la reserva y libera su disponibilidad.' : 'Reservas revisará tu pedido. La reserva sigue vigente hasta recibir la confirmación de cancelación.'}</p>
          <label className="block">Motivo<Textarea required minLength={3} maxLength={1000} value={reason} onChange={e => setReason(e.target.value)} /></label>
          <label className="flex gap-2 items-start"><Checkbox checked={accepted} onCheckedChange={v => setAccepted(v === true)} />
            {direct ? 'Confirmo que quiero cancelar esta reserva.' : 'Entiendo que estoy enviando una solicitud de cancelación.'}</label>
          <Button type="button" onClick={submitCancellation} disabled={!accepted || reason.trim().length < 3 || mutation.isPending || booking.isFetching}>
            {mutation.isPending ? 'Procesando…' : direct ? 'Confirmar cancelación' : 'Enviar solicitud de cancelación'}</Button>
        </form>}
      {mutation.isError && <p role="alert">{mutation.error.message}</p>}
      <p>Para cualquier consulta: <a className="underline" href={`mailto:${b.hotelEmail}`} referrerPolicy="no-referrer">{b.hotelEmail}</a></p>
    </>}
  </main>;
}
