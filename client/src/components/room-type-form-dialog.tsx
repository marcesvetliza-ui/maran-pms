import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { InsertRoomType } from "@shared/schema";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, parseApiErrorPayload, queryClient } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const emptyType = () => ({ code: "", name: "", description: "", baseOccupancy: 2, maxOccupancy: 2 });

/** Uses the same room-management permission and API as the room catalogue. */
export function RoomTypeFormDialog({ open, onOpenChange }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [form, setForm] = useState(emptyType);
  const [error, setError] = useState("");
  const { toast } = useToast();
  useEffect(() => {
    if (open) { setForm(emptyType()); setError(""); }
  }, [open]);

  const mutation = useMutation({
    mutationFn: async (data: InsertRoomType) => {
      const response = await apiRequest("POST", "/api/room-types", data);
      return response.json();
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["/api/room-types"] });
      toast({ title: "Tipo de habitación creado", description: `Ya podés usar ${form.name.trim()} al crear habitaciones y tarifas.` });
      onOpenChange(false);
    },
    onError: (cause: Error) => {
      setError(parseApiErrorPayload(cause)?.error || cause.message || "No se pudo guardar el tipo de habitación.");
    },
  });

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (mutation.isPending) return;
    setError("");
    if (!form.code.trim() || !form.name.trim()) {
      setError("Completá el código y el nombre del tipo de habitación.");
      return;
    }
    if (!Number.isInteger(form.baseOccupancy) || !Number.isInteger(form.maxOccupancy) ||
        form.baseOccupancy < 1 || form.maxOccupancy < form.baseOccupancy) {
      setError("La ocupación máxima debe ser igual o mayor que la base; ambas deben ser enteros positivos.");
      return;
    }
    mutation.mutate({ ...form, code: form.code.trim(), name: form.name.trim(), description: form.description.trim() || null });
  };

  return (
    <Dialog open={open} onOpenChange={(value) => { if (!mutation.isPending) onOpenChange(value); }}>
      <DialogContent className="operational-dialog">
        <DialogHeader>
          <DialogTitle>Nuevo tipo de habitación</DialogTitle>
          <DialogDescription>Definí la categoría y su capacidad. Después podrás crear sus habitaciones y tarifas.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="operational-form">
          <div className="operational-body grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="room-type-code">Código</Label>
              <Input id="room-type-code" value={form.code} required maxLength={40} placeholder="DOB"
                onChange={(event) => setForm({ ...form, code: event.target.value })} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="room-type-name">Nombre del tipo</Label>
              <Input id="room-type-name" value={form.name} required maxLength={100} placeholder="Doble"
                onChange={(event) => setForm({ ...form, name: event.target.value })} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="room-type-base">Ocupación base</Label>
              <Input id="room-type-base" type="number" min={1} step={1} required value={form.baseOccupancy}
                onChange={(event) => setForm({ ...form, baseOccupancy: Number(event.target.value) })} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="room-type-max">Ocupación máxima</Label>
              <Input id="room-type-max" type="number" min={form.baseOccupancy || 1} step={1} required value={form.maxOccupancy}
                onChange={(event) => setForm({ ...form, maxOccupancy: Number(event.target.value) })} />
            </div>
            <div className="grid gap-2 sm:col-span-2">
              <Label htmlFor="room-type-description">Descripción</Label>
              <Textarea id="room-type-description" value={form.description} maxLength={1000}
                onChange={(event) => setForm({ ...form, description: event.target.value })} />
            </div>
            {error && <p role="alert" className="text-sm text-destructive sm:col-span-2">{error}</p>}
          </div>
          <DialogFooter className="operational-footer">
            <Button type="button" variant="outline" disabled={mutation.isPending} onClick={() => onOpenChange(false)}>Cancelar</Button>
            <Button type="submit" disabled={mutation.isPending}>{mutation.isPending ? "Guardando…" : "Crear tipo de habitación"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
