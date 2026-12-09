import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, parseApiError, queryClient } from "@/lib/queryClient";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "./ui/dialog";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Textarea } from "./ui/textarea";
import { formatDisplayDate } from "@shared/date-display";
import type {
  GroupBlockDeletePreview,
  GroupSlotReleasePreview,
  GroupRestorePreview,
} from "@shared/groupBlockLifecycle";

async function refreshGroupLifecycle() {
  await Promise.all(
    [
      "/api/groups",
      "/api/reservations",
      "/api/planning",
      "/api/rooms",
      "/api/cancelled-reservations",
    ].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
  );
  await queryClient.invalidateQueries({
    predicate: (q) => {
      const key = q.queryKey[0];
      return (
        typeof key === "string" &&
        ["/api/groups/", "/api/reservations/"].some((prefix) =>
          key.startsWith(prefix),
        )
      );
    },
  });
}
export function GroupBlockDeleteDialog({
  blockId,
  onClose,
  onDeleted,
}: {
  blockId: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [reason, setReason] = useState(""),
    [confirmed, setConfirmed] = useState(false);
  const preview = useQuery<GroupBlockDeletePreview>({
    queryKey: [`/api/group-blocks/${blockId}/delete-preview`],
    staleTime: 0,
  });
  useEffect(() => setConfirmed(false), [preview.data?.fingerprint]);
  const mutation = useMutation({
    mutationFn: () =>
      apiRequest("DELETE", `/api/group-blocks/${blockId}`, {
        fingerprint: preview.data!.fingerprint,
        reason: reason.trim(),
        confirmed,
      }),
    onSuccess: async () => {
      await refreshGroupLifecycle();
      onDeleted();
    },
    onError: () => {
      setConfirmed(false);
      void preview.refetch();
    },
  });
  const data = preview.data,
    busy = mutation.isPending;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="sm:max-w-xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Revisar eliminación del bloque</DialogTitle>
          <DialogDescription>
            Eliminar el bloque también cancela sus reservas de cupo. Un cupo sin
            pasajero puede tener una habitación asignada.
          </DialogDescription>
        </DialogHeader>
        {preview.isFetching && (
          <p role="status">Verificando bloque y reservas…</p>
        )}
        {preview.error && <p role="alert">{parseApiError(preview.error)}</p>}
        {data && (
          <>
            <p className="font-medium">
              {data.category} · {data.quantity} cupo(s)
            </p>
            <p className="text-sm">
              Se cancelarán{" "}
              <strong>{data.reservations.length} reserva(s)</strong>. Quedarán
              en Canceladas del grupo para revisar su restauración.
            </p>
            <ul className="space-y-1 text-sm">
              {data.reservations.map((r) => (
                <li key={r.id}>
                  Hab. {r.roomNumber} · {formatDisplayDate(r.checkIn)} →{" "}
                  {formatDisplayDate(r.checkOut)} · {r.code}
                </li>
              ))}
            </ul>
            {data.blockers.map((text) => (
              <p role="alert" key={text} className="text-sm text-destructive">
                {text}
              </p>
            ))}
            {data.canDelete && (
              <>
                <label className="block space-y-1 text-sm">
                  Motivo de eliminación
                  <Textarea
                    aria-label="Motivo de eliminación"
                    maxLength={1000}
                    disabled={busy}
                    value={reason}
                    onChange={(e) => {
                      setReason(e.target.value);
                      setConfirmed(false);
                    }}
                  />
                </label>
                <label className="flex items-start gap-2 text-sm">
                  <Checkbox
                    disabled={busy}
                    checked={confirmed}
                    onCheckedChange={(v) => setConfirmed(v === true)}
                  />
                  <span>
                    Confirmo eliminar el bloque y cancelar las{" "}
                    {data.reservations.length} reservas indicadas.
                  </span>
                </label>
              </>
            )}
          </>
        )}
        {mutation.error && (
          <p role="alert" className="text-sm text-destructive">
            {parseApiError(mutation.error)}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Volver
          </Button>
          <Button
            variant="destructive"
            disabled={
              busy ||
              preview.isFetching ||
              !data?.canDelete ||
              reason.trim().length < 5 ||
              !confirmed
            }
            onClick={() => mutation.mutate()}
          >
            {busy
              ? "Eliminando…"
              : data?.reservations.length
                ? `Eliminar y cancelar ${data.reservations.length} reservas`
                : "Eliminar bloque vacío"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function GroupReservationRestoreDialog({
  groupId,
  reservationIds,
  onClose,
  onRestored,
}: {
  groupId: string;
  reservationIds: string[];
  onClose: () => void;
  onRestored: () => void;
}) {
  const [rooms, setRooms] = useState<Record<string, string>>({});
  const [reason, setReason] = useState(""),
    [confirmed, setConfirmed] = useState(false);
  const url = `/api/groups/${groupId}/restore-preview`;
  const preview = useQuery<GroupRestorePreview>({
    queryKey: [url, reservationIds, rooms],
    staleTime: 0,
    queryFn: async () =>
      (
        await apiRequest("POST", url, {
          reservationIds,
          roomReassignments: rooms,
        })
      ).json(),
  });
  useEffect(() => setConfirmed(false), [preview.data?.fingerprint]);
  const mutation = useMutation({
    mutationFn: async () =>
      (
        await apiRequest(
          "POST",
          `/api/groups/${groupId}/restore-reservations`,
          {
            reservationIds,
            roomReassignments: Object.fromEntries(
              preview.data!.rows.map((r) => [r.id, r.roomId]),
            ),
            fingerprint: preview.data!.fingerprint,
            reason: reason.trim(),
            confirmed,
          },
        )
      ).json(),
    onSuccess: async () => {
      await refreshGroupLifecycle();
      onRestored();
    },
    onError: () => {
      setConfirmed(false);
      void preview.refetch();
    },
  });
  const data = preview.data,
    busy = mutation.isPending;
  const money = (n: string) =>
    Number(n).toLocaleString("es-AR", { style: "currency", currency: "ARS" });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="sm:max-w-2xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Restaurar reservas del grupo</DialogTitle>
          <DialogDescription>
            Se recuperan los mismos códigos, fechas y precios como reservas
            confirmadas, sin hacer check-in. Se vuelve a comprobar la
            disponibilidad.
          </DialogDescription>
        </DialogHeader>
        {preview.isFetching && (
          <p role="status">Revisando habitaciones y cupos…</p>
        )}
        {preview.error && (
          <div role="alert">
            <p>{parseApiError(preview.error)}</p>
            <Button variant="outline" onClick={() => void preview.refetch()}>
              Volver a revisar
            </Button>
          </div>
        )}
        {data && (
          <>
            <div className="space-y-3">
              {data.rows.map((r) => (
                <div
                  key={r.id}
                  className="rounded-md border p-3 space-y-2 text-sm"
                >
                  <p className="font-medium">
                    {r.code} · {r.category}
                  </p>
                  <p>
                    {formatDisplayDate(r.checkIn)} →{" "}
                    {formatDisplayDate(r.checkOut)} · {money(r.total)}
                  </p>
                  <label className="block space-y-1">
                    <span>
                      Habitación a recuperar (anterior: {r.originalRoomNumber})
                    </span>
                    <select
                      aria-label={`Habitación ${r.code}`}
                      className="w-full rounded border bg-background p-2"
                      disabled={busy || preview.isFetching}
                      value={rooms[r.id] ?? r.roomId ?? ""}
                      onChange={(e) => {
                        setRooms((current) => ({
                          ...current,
                          [r.id]: e.target.value,
                        }));
                        setConfirmed(false);
                      }}
                    >
                      <option value="" disabled>
                        Elegí una habitación disponible
                      </option>
                      {r.rooms.map((room) => (
                        <option key={room.id} value={room.id}>
                          Hab. {room.number}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              ))}
            </div>
            <div className="rounded-md border p-3 text-sm space-y-1">
              <p className="font-medium">Cupos que quedarán en el grupo</p>
              {data.blocks.map((b, i) => (
                <p key={b.id || i}>
                  {b.category}:{" "}
                  {b.id
                    ? `${b.beforeQuantity} → ${b.quantity}`
                    : `crear ${b.quantity} cupo(s)`}{" "}
                  · {formatDisplayDate(b.checkIn)} →{" "}
                  {formatDisplayDate(b.checkOut)}
                </p>
              ))}
              {data.recoveredActiveSlots > 0 && (
                <p>
                  También se vincularán a su bloque {data.recoveredActiveSlots}{" "}
                  asignaciones activas que quedaron sin bloque.
                </p>
              )}
            </div>
            {data.blockers.map((text) => (
              <p key={text} role="alert" className="text-sm text-destructive">
                {text}
              </p>
            ))}
            <label className="block space-y-1 text-sm">
              Motivo de restauración
              <Textarea
                aria-label="Motivo de restauración"
                maxLength={1000}
                value={reason}
                disabled={busy}
                onChange={(e) => {
                  setReason(e.target.value);
                  setConfirmed(false);
                }}
              />
            </label>
            <label className="flex items-start gap-2 text-sm">
              <Checkbox
                checked={confirmed}
                disabled={busy || preview.isFetching || !data.canRestore}
                onCheckedChange={(v) => setConfirmed(v === true)}
              />
              <span>
                Confirmo recuperar estas reservas y sus cupos conservando
                fechas, tarifas y registros originales.
              </span>
            </label>
          </>
        )}
        {mutation.error && (
          <p role="alert" className="text-sm text-destructive">
            {parseApiError(mutation.error)}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Volver
          </Button>
          <Button
            disabled={
              busy ||
              preview.isFetching ||
              !data?.canRestore ||
              reason.trim().length < 5 ||
              !confirmed
            }
            onClick={() => mutation.mutate()}
          >
            {busy
              ? "Restaurando…"
              : `Restaurar ${reservationIds.length} reserva(s)`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function GroupSlotReleaseDialog({
  blockId,
  onClose,
  onReleased,
}: {
  blockId: string;
  onClose: () => void;
  onReleased: () => void;
}) {
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const preview = useQuery<GroupSlotReleasePreview>({
    queryKey: [`/api/group-blocks/${blockId}/release-slot-preview`],
    staleTime: 0,
  });
  useEffect(() => setConfirmed(false), [preview.data?.fingerprint]);
  const mutation = useMutation({
    mutationFn: () =>
      apiRequest("POST", `/api/group-blocks/${blockId}/release-slot`, {
        fingerprint: preview.data!.fingerprint,
        reason: reason.trim(),
        confirmed,
      }),
    onSuccess: async () => {
      await refreshGroupLifecycle();
      onReleased();
    },
    onError: () => {
      setConfirmed(false);
      void preview.refetch();
    },
  });
  const data = preview.data,
    busy = mutation.isPending;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="sm:max-w-xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Liberar un cupo sin reserva</DialogTitle>
          <DialogDescription>
            El pendiente representa un cupo del grupo; la habitación donde se
            muestra es orientativa. Se conservarán las reservas asignadas y sus
            cuentas.
          </DialogDescription>
        </DialogHeader>
        {preview.isPending && <p>Cargando revisión del cupo…</p>}
        {preview.error && <p role="alert">{parseApiError(preview.error)}</p>}
        {data && (
          <>
            <p>
              <strong>
                {data.groupName} · {data.category}
              </strong>
            </p>
            <p>
              {formatDisplayDate(data.checkIn)} →{" "}
              {formatDisplayDate(data.checkOut)}
            </p>
            <p>
              Cupos del bloque:{" "}
              <strong>
                {data.beforeQuantity} → {data.afterQuantity}
              </strong>
              . Reservas vinculadas que se conservan:{" "}
              <strong>{data.linkedReservations}</strong>.
            </p>
            {data.blockers.map((text) => (
              <p role="alert" key={text}>
                {text}
              </p>
            ))}
            {data.canRelease && (
              <>
                <label className="block space-y-1">
                  Motivo de liberación
                  <Textarea
                    aria-label="Motivo de liberación"
                    maxLength={1000}
                    disabled={busy}
                    value={reason}
                    onChange={(e) => {
                      setReason(e.target.value);
                      setConfirmed(false);
                    }}
                  />
                </label>
                <label className="flex items-start gap-2">
                  <Checkbox
                    disabled={busy}
                    checked={confirmed}
                    onCheckedChange={(v) => setConfirmed(v === true)}
                  />
                  <span>
                    Confirmo liberar un solo cupo sin reserva de este bloque.
                  </span>
                </label>
              </>
            )}
          </>
        )}
        {mutation.error && <p role="alert">{parseApiError(mutation.error)}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Volver
          </Button>
          <Button
            disabled={
              busy ||
              preview.isFetching ||
              !data?.canRelease ||
              reason.trim().length < 5 ||
              !confirmed
            }
            onClick={() => mutation.mutate()}
          >
            {busy ? "Liberando…" : "Liberar 1 cupo"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
