import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatDisplayDate } from '@shared/date-display';

type Block = { id: string; roomId: string; blockFrom: string; blockTo: string };
type Room = { id: string; roomNumber: string; floor: number };
export function MaintenanceOrderBlocks({ blocks, rooms, busy, onSave, onRemove }: {
  blocks: Block[]; rooms: Room[]; busy: boolean;
  onSave: (block: Block, from: string, to: string) => void;
  onRemove: (block: Block) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [from, setFrom] = useState(''), [to, setTo] = useState('');
  return <section className="min-w-0 rounded-lg border border-orange-200 bg-orange-50 p-3 dark:border-orange-800 dark:bg-orange-950/30">
    <p className="text-sm font-medium">Habitaciones de esta orden · {blocks.length} bloqueos</p>
    <p className="text-xs text-muted-foreground mb-2">Cada habitación conserva su bloqueo en el planning. Podés corregir fechas o liberar una habitación sin eliminar la orden.</p>
    <div className="max-h-64 overflow-y-auto space-y-2">
      {blocks.map(block => {
        const room = rooms.find(room => room.id === block.roomId);
        const label = room ? `Hab. ${room.roomNumber} · Piso ${room.floor}` : `Habitación ${block.roomId}`;
        return <div key={block.id} className="rounded border bg-background p-2 space-y-2" data-testid={`order-block-${block.id}`}>
          <p className="text-sm font-medium">{label}</p>
          <p className="text-xs">{formatDisplayDate(block.blockFrom)} → {formatDisplayDate(block.blockTo)}</p>
          {editing === block.id ? <div className="space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <Label className="min-w-0 text-xs">Desde<Input className="min-w-0 w-full" type="date" aria-label={`Desde ${label}`} value={from} onChange={e => setFrom(e.target.value)} /></Label>
              <Label className="min-w-0 text-xs">Hasta<Input className="min-w-0 w-full" type="date" aria-label={`Hasta ${label}`} value={to} min={from} onChange={e => setTo(e.target.value)} /></Label>
            </div>
            <Button size="sm" disabled={busy || !from || !to || to < from} onClick={() => { onSave(block, from, to); setEditing(null); }}>Guardar fechas</Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancelar edición</Button>
          </div> : <div className="flex flex-wrap gap-1">
            <Button size="sm" variant="outline" disabled={busy} aria-label={`Editar fechas ${label}`} onClick={() => { setEditing(block.id); setFrom(block.blockFrom); setTo(block.blockTo); }}>Editar fechas</Button>
            <Button size="sm" variant="ghost" disabled={busy} aria-label={`Quitar bloqueo ${label}`} onClick={() => onRemove(block)}>Quitar bloqueo</Button>
          </div>}
        </div>;
      })}
    </div>
  </section>;
}
