import { useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { apiRequest } from '@/lib/queryClient';

const endpoint = '/api/admin/booking-engine/communications';
type Settings = { hotelEmail: string; notifyHotel: boolean; notifyGuest: boolean; cancellationMode: 'request' | 'self' };
const statuses: Record<string, string> = { queued: 'En cola', processing: 'Enviando', sent: 'Enviado', failed: 'Falló', unknown: 'Resultado incierto · verificar', skipped: 'Omitido' };
const events: Record<string, string> = { received: 'Solicitud recibida', confirmed: 'Confirmación', cancelled: 'Cancelación', cancellation_requested: 'Pedido de cancelación' };
export function BookingCommunicationsPanel() {
  const query = useQuery<{ settings: Settings; readiness: { ok: boolean; reason?: string }; messages: any[] }>({ queryKey: [endpoint],
    queryFn: async () => (await apiRequest('GET', endpoint)).json(), refetchInterval: 30_000 });
  const [draft, setDraft] = useState<Settings | null>(null);
  const save = useMutation({ mutationFn: async () => { await apiRequest('PATCH', endpoint, draft); },
    onSuccess: async () => { await query.refetch(); setDraft(null); } });
  const retry = useMutation({ mutationFn: async (id: string) => { await apiRequest('POST', `${endpoint}/${id}/retry`, {}); }, onSuccess: () => query.refetch() });
  const value = draft || query.data?.settings;
  const change = (patch: Partial<Settings>) => { if (value) setDraft({ ...value, ...patch }); save.reset(); };
  return <Card><CardHeader><CardTitle>Correo y cancelaciones del motor</CardTitle></CardHeader><CardContent className="space-y-4">
    {query.isLoading && <p>Cargando configuración…</p>}
    {query.isError && <p role="alert">No se pudo consultar la configuración. <Button onClick={() => query.refetch()}>Reintentar</Button></p>}
    {value && <form className="space-y-4" onSubmit={e => { e.preventDefault(); save.mutate(); }}>
      <label className="block">Correo que recibe las reservas y pedidos de cancelación
        <Input type="email" required maxLength={254} value={value.hotelEmail} onChange={e => change({ hotelEmail: e.target.value })} />
      </label>
      <label className="flex items-center gap-3"><Switch checked={value.notifyHotel} onCheckedChange={v => change({ notifyHotel: v })} />Avisar a Reservas</label>
      <label className="flex items-center gap-3"><Switch checked={value.notifyGuest} onCheckedChange={v => change({ notifyGuest: v })} />Enviar avisos al huésped con su enlace de gestión</label>
      <label className="block">Cancelación desde el enlace del huésped
        <select className="block border rounded-md p-2 bg-background" value={value.cancellationMode} onChange={e => change({ cancellationMode: e.target.value as Settings['cancellationMode'] })}>
          <option value="request">Solicitar a Reservas para su aprobación</option>
          <option value="self">Cancelar directamente cuando no tenga movimientos</option>
        </select>
      </label>
      <p className="text-sm text-muted-foreground">La cancelación directa sólo permite reservas sin ingreso, sin movimientos ni comprobantes y hasta el día de llegada. Los vouchers y los cobros en línea habilitados requieren revisión de Reservas. En los demás casos se solicita a Reservas o se indica contactar al hotel.</p>
      {!query.data?.readiness.ok && <p role="alert">{query.data?.readiness.reason} Revisá la configuración general de correo del PMS; los problemas de envío aparecen debajo.</p>}
      <Button type="button" onClick={e => { if (draft && e.currentTarget.form?.reportValidity()) save.mutate(); }} disabled={!draft || save.isPending}>{save.isPending ? 'Guardando…' : 'Guardar correo y cancelaciones'}</Button>
      {save.isSuccess && <p role="status">Configuración guardada</p>}
      {save.isError && <p role="alert">No se pudo guardar la configuración</p>}
    </form>}
    <div className="flex justify-between items-center"><h3 className="font-semibold">Últimos avisos del motor</h3><Button variant="outline" onClick={() => query.refetch()}>Actualizar avisos</Button></div>
    <p className="text-sm text-muted-foreground">Los nuevos eventos generan avisos. Las reservas anteriores no se reenvían automáticamente. «Enviado» indica aceptación por el proveedor de correo; revisá también spam.</p>
    {query.data?.messages.length === 0 && <p>Todavía no hay avisos registrados.</p>}
    <ul className="space-y-3">{query.data?.messages.map(m => <li key={m.id} className="border rounded-md p-3 text-sm space-y-1">
      <p className="font-medium">{m.reservationCode} · {events[m.event]} · {m.audience === 'hotel' ? 'Reservas' : 'Huésped'}</p>
      <p>{statuses[m.status]}{m.recipient ? ` · ${m.recipient}` : ''}</p>{m.lastError && <p>{m.lastError}</p>}
      {['failed', 'skipped'].includes(m.status) && <Button size="sm" variant="outline" disabled={retry.isPending} onClick={() => retry.mutate(m.id)}>Reintentar este aviso</Button>}
    </li>)}</ul>
    {retry.isError && <p role="alert">No se pudo preparar el reintento. Actualizá los avisos y verificá su estado.</p>}
  </CardContent></Card>;
}
