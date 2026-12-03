import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { maintenanceRequestInput } from '@shared/maintenanceRequests';
import { apiRequest, parseApiError, queryClient } from '@/lib/queryClient';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

const initial = { title: '', description: '', roomId: '', location: '', category: 'general', priority: 'medium', notes: '' };
const categories = { general: 'General', plumbing: 'Plomería', electrical: 'Electricidad', hvac: 'Climatización', furniture: 'Mobiliario', cleaning: 'Limpieza', appliances: 'Electrodomésticos', structure: 'Estructura' };
const priorities = { low: 'Baja', medium: 'Media', high: 'Alta', urgent: 'Urgente' };

export function MaintenanceRequestButton({ allowed, rooms, roomsError }: {
  allowed: boolean; rooms: { id: string; roomNumber: string; floor: number }[]; roomsError?: boolean;
}) {
  const [open, setOpen] = useState(false), [draft, setDraft] = useState(initial), [validation, setValidation] = useState('');
  const { toast } = useToast();
  const create = useMutation({
    mutationFn: async (data: ReturnType<typeof maintenanceRequestInput.parse>) => (await apiRequest('POST', '/api/maintenance/work-orders', data)).json(),
    onSuccess: order => {
      queryClient.invalidateQueries({ queryKey: ['/api/maintenance/work-orders'] });
      queryClient.invalidateQueries({ queryKey: ['/api/maintenance/dashboard'] });
      setDraft(initial); setValidation(''); setOpen(false);
      toast({ title: 'Solicitud creada', description: `${order.orderCode} · Pendiente de gestión por Mantenimiento.` });
    },
  });
  return <>
    <Button disabled={!allowed} title={!allowed ? 'Requiere el permiso Crear solicitudes de mantenimiento' : undefined} onClick={() => { create.reset(); setValidation(''); setOpen(true); }}>Nueva solicitud</Button>
    <Dialog open={open && allowed} onOpenChange={value => { if (!create.isPending) setOpen(value); }}>
      <DialogContent className="max-w-xl max-h-[90vh] flex flex-col overflow-hidden">
        <DialogHeader><DialogTitle>Nueva solicitud de mantenimiento</DialogTitle><DialogDescription>Informá el problema. La orden se registra pendiente para que Mantenimiento organice su atención.</DialogDescription></DialogHeader>
        <form className="min-h-0 flex flex-col gap-4" onSubmit={event => {
          event.preventDefault(); if (!allowed || create.isPending) return;
          const result = maintenanceRequestInput.safeParse(draft);
          if (!result.success) { setValidation(result.error.issues[0]?.message || 'Revisá los datos'); return; }
          setValidation(''); create.mutate(result.data);
        }}>
          <div className="overflow-y-auto min-h-0 space-y-3 pr-1">
            <label className="block text-sm">Título<Input required maxLength={200} value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })}/></label>
            <label className="block text-sm">Detalle del problema<Textarea maxLength={4000} value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })}/></label>
            <label className="block text-sm">Habitación<select aria-label="Habitación" className="w-full rounded-md border bg-background p-2" value={draft.roomId} onChange={event => setDraft({ ...draft, roomId: event.target.value })}>
              <option value="">Otra ubicación / sin habitación</option>{[...rooms].sort((a,b) => Number(a.roomNumber)-Number(b.roomNumber)).map(room => <option key={room.id} value={room.id}>Hab. {room.roomNumber} · Piso {room.floor}</option>)}
            </select></label>
            {roomsError && <p className="text-sm text-destructive">No se pudieron consultar las habitaciones. Podés describir otra ubicación o volver a cargar el módulo.</p>}
            <label className="block text-sm">Ubicación o sector<Input maxLength={250} value={draft.location} onChange={event => setDraft({ ...draft, location: event.target.value })}/></label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">Categoría<select aria-label="Categoría" className="w-full rounded-md border bg-background p-2" value={draft.category} onChange={event => setDraft({ ...draft, category: event.target.value })}>{Object.entries(categories).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>
              <label className="text-sm">Prioridad<select aria-label="Prioridad" className="w-full rounded-md border bg-background p-2" value={draft.priority} onChange={event => setDraft({ ...draft, priority: event.target.value })}>{Object.entries(priorities).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label>
            </div>
            <label className="block text-sm">Notas<Textarea maxLength={4000} value={draft.notes} onChange={event => setDraft({ ...draft, notes: event.target.value })}/></label>
            {(validation || create.error) && <p role="alert" className="text-sm text-destructive">{validation || parseApiError(create.error)}</p>}
          </div>
          <DialogFooter className="shrink-0"><Button type="button" variant="outline" disabled={create.isPending} onClick={() => setOpen(false)}>Cancelar</Button><Button type="submit" disabled={create.isPending}>{create.isPending ? 'Registrando…' : 'Crear solicitud'}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </>;
}
