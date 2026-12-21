import { activeEventRoom, isParqueUrquiza, parqueUrquizaParts, type PlanningRoom } from "@shared/eventPlanning";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";

export function EventRoomPicker({ rooms, value, onChange }: { rooms: (PlanningRoom & { capacity?: number })[]; value: string[]; onChange: (ids: string[]) => void }) {
  const parts = parqueUrquizaParts(rooms);
  return <fieldset className="space-y-2 rounded-lg border p-3">
    <legend className="px-1 text-sm font-medium">Salones del evento</legend>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
      {rooms.filter(room => activeEventRoom(room) || value.includes(room.id)).map(room => {
        const components = room.componentRoomIds?.length ? room.componentRoomIds : isParqueUrquiza(room) ? parts : [];
        const parent = rooms.find(other => value.includes(other.id) && (other.componentRoomIds?.length ? other.componentRoomIds : isParqueUrquiza(other) ? parts : []).includes(room.id));
        return <label key={room.id} className={`flex items-start gap-2 rounded-md border p-2 cursor-pointer ${value.includes(room.id) || parent ? "border-primary bg-primary/5" : "border-transparent"}`}>
          <Checkbox className="mt-1" aria-label={room.name} checked={value.includes(room.id) || Boolean(parent)} disabled={((room.status === "maintenance" || !activeEventRoom(room)) && !value.includes(room.id)) || Boolean(parent)} onCheckedChange={checked => onChange(checked === true ? [...value.filter(id => !components.includes(id)), room.id] : value.filter(id => id !== room.id))} />
          <span className="text-sm">{room.name}<span className="block text-xs text-muted-foreground">{parent ? `Incluido en ${parent.name}` : !activeEventRoom(room) ? "Inactivo" : room.status === "maintenance" ? "En mantenimiento" : room.capacity ? `Capacidad: ${room.capacity}` : ""}{isParqueUrquiza(room) ? " · Incluye Mitre y Rivadavia" : ""}</span></span>
        </label>;
      })}
    </div>
    {parts.length === 2 && !rooms.some(isParqueUrquiza) && <Button type="button" size="sm" variant="outline" onClick={() => onChange([...new Set([...value, ...parts])])}>Parque Urquiza: seleccionar Mitre y Rivadavia</Button>}
    <p className="text-xs text-muted-foreground">Podés elegir varios salones para la misma ficha y cuenta.</p>
  </fieldset>;
}
