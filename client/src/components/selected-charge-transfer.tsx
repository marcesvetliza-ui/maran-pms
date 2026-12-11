import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { apiRequest } from "@/lib/queryClient";
import { compareReservationsByRoom } from "@/lib/reservation-list-order";
import { useToast } from "@/hooks/use-toast";
export type SelectedTransferSource = {
  id: string;
  description: string;
  amountCents: number;
  category?: string;
};
const money = (value: number) =>
  (value / 100).toLocaleString("es-AR", { style: "currency", currency: "ARS" });
export function SelectedChargeTransferDialog({
  open,
  onClose,
  reservationId,
  sources,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  reservationId: string;
  sources: SelectedTransferSource[];
  onSuccess: () => void;
}) {
  const { toast } = useToast();
  const [target, setTarget] = useState(""),
    [note, setNote] = useState(""),
    [pending, setPending] = useState(false),
    [error, setError] = useState("");
  const attempt = useRef<any>(null),
    wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) {
      setTarget("");
      setNote("");
      setError("");
      attempt.current = null;
    }
    wasOpen.current = open;
  }, [open]);
  const rooms = useQuery<any[]>({
    queryKey: [
      "/api/reservations",
      "active-for-selected-transfer",
      reservationId,
    ],
    queryFn: async () => {
      const r = await apiRequest("GET", "/api/reservations");
      const all = await r.json();
      return all
        .filter(
          (row: any) =>
            row.status === "checked_in" && String(row.id) !== reservationId,
        )
        .sort(compareReservationsByRoom);
    },
    enabled: open,
  });
  const total = sources.reduce((sum, s) => sum + s.amountCents, 0);
  async function submit() {
    if (pending || !target || !sources.length) return;
    const body = attempt.current ?? {
      requestId: crypto.randomUUID(),
      targetReservationId: target,
      sources: sources.map(({ id, amountCents }) => ({ id, amountCents })),
      note: note.trim(),
    };
    attempt.current = body;
    setPending(true);
    setError("");
    try {
      const response = await apiRequest(
        "POST",
        `/api/reservations/${reservationId}/transfer-selected-charges`,
        body,
      );
      const result = await response.json();
      if (
        result.success !== true ||
        result.targetReservationId !== body.targetReservationId ||
        result.accommodationTransferred !== false ||
        result.chargesTransferred !== body.sources.length ||
        Math.round(Number(result.amount) * 100) !==
          body.sources.reduce((sum: number, s: any) => sum + s.amountCents, 0)
      )
        throw new Error(
          "No se pudo verificar la transferencia. Reintentá la misma operación.",
        );
      toast({ title: "Cargos seleccionados transferidos" });
      onSuccess();
    } catch (e: any) {
      let message = e.message || "No se pudo confirmar la transferencia.";
      try {
        message =
          JSON.parse(message.slice(message.indexOf("{"))).error || message;
      } catch {}
      setError(message);
    } finally {
      setPending(false);
    }
  }
  const locked = pending || !!attempt.current;
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value && !pending) onClose();
      }}
    >
      <DialogContent className="max-w-lg max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Transferir a otra habitación</DialogTitle>
          <DialogDescription>
            Se trasladarán únicamente los cargos marcados en Prefactura. El
            alojamiento conserva su cuenta actual.
          </DialogDescription>
        </DialogHeader>
        <Label htmlFor="selected-transfer-room">Habitación destino</Label>
        <Select
          value={target}
          onValueChange={setTarget}
          disabled={locked || rooms.isPending || rooms.isError}
        >
          <SelectTrigger id="selected-transfer-room">
            <SelectValue placeholder="Seleccionar habitación activa…" />
          </SelectTrigger>
          <SelectContent>
            {(rooms.data || []).map((room) => (
              <SelectItem key={room.id} value={String(room.id)}>
                Hab. {room.room?.roomNumber || "?"} —{" "}
                {room.guest?.lastName || ""} {room.guest?.firstName || ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {rooms.isError && (
          <p role="alert">
            No se pudieron cargar las habitaciones.{" "}
            <Button variant="ghost" onClick={() => rooms.refetch()}>
              Reintentar
            </Button>
          </p>
        )}
        <div className="space-y-2">
          <h3 className="text-sm font-medium">
            Cargos seleccionados para transferir
          </h3>
          <ul className="divide-y rounded border">
            {sources.map((source) => (
              <li
                key={source.id}
                className="flex justify-between gap-3 p-3 text-sm"
              >
                <span>{source.description}</span>
                <strong className="shrink-0 tabular-nums">
                  {money(source.amountCents)}
                </strong>
              </li>
            ))}
          </ul>
          <p className="flex justify-between font-semibold">
            <span>Total a transferir</span>
            <span>{money(total)}</span>
          </p>
        </div>
        <Label htmlFor="selected-transfer-note">Nota (opcional)</Label>
        <Input
          id="selected-transfer-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          disabled={locked}
          maxLength={500}
        />
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Volver a seleccionar
          </Button>
          <Button
            onClick={submit}
            disabled={pending || !target || !sources.length || rooms.isError}
          >
            {pending
              ? "Transfiriendo…"
              : attempt.current
                ? "Reintentar transferencia"
                : "Transferir cargos seleccionados"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
