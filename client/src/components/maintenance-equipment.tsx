import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useAuth } from "@/App";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { formatHotelDateTime } from "@/lib/hotelTime";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Plus, Search, Wrench, Loader2 } from "lucide-react";
import {
  equipmentInput,
  equipmentStates,
  EQUIPMENT_MANAGE,
  type MaintenanceEquipment,
  type EquipmentInput,
  type EquipmentDetail,
  type EquipmentEvent,
} from "@shared/maintenanceEquipment";
import { MAINTENANCE_REQUEST_CREATE } from "@shared/maintenanceRequests";

function errorMessage(error: Error) {
  const match = error.message.match(/^\d+:\s*([\s\S]+)$/);
  if (match) {
    try {
      const payload = JSON.parse(match[1]);
      return payload.message || payload.error || "Volvé a intentarlo.";
    } catch {
      return "Volvé a intentarlo.";
    }
  }
  return error.message;
}
const catalogKey = ["/api/maintenance/equipment"];
const selectClass =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm";
const orderStates: Record<string, string> = {
  pending: "Pendiente",
  assigned: "Asignada",
  in_progress: "En progreso",
  completed: "Completada",
  cancelled: "Cancelada",
};
const empty: EquipmentInput = {
  name: "",
  roomId: null,
  location: null,
  category: null,
  brand: null,
  model: null,
  serialNumber: null,
  status: "operational",
  notes: null,
};
type Room = { id: string; roomNumber: string };
export const equipmentLocation = (e: MaintenanceEquipment) =>
  [e.roomNumber ? `Hab. ${e.roomNumber}` : "", e.location]
    .filter(Boolean)
    .join(" · ") || "Sin ubicación";
function invalidate() {
  queryClient.invalidateQueries({ queryKey: catalogKey });
  queryClient.invalidateQueries({ queryKey: ["/api/maintenance/work-orders"] });
  queryClient.invalidateQueries({ queryKey: ["/api/maintenance/dashboard"] });
}
const eventLabels = {
  created: "Ficha creada",
  edited: "Ficha actualizada",
  linked: "Orden vinculada",
  unlinked: "Orden desvinculada",
  order_updated: "Orden actualizada",
  order_deleted: "Orden eliminada · historial conservado",
};
function EventDetail({ event }: { event: EquipmentEvent }) {
  const { before, after } = event;
  if (event.kind === "created")
    return (
      <p>
        {after?.name} ·{" "}
        {[after?.roomNumber && `Hab. ${after.roomNumber}`, after?.location]
          .filter(Boolean)
          .join(" · ")}
      </p>
    );
  if (event.kind === "edited") {
    const fields: Record<string, string> = {
      name: "Nombre",
      roomId: "Habitación",
      location: "Ubicación",
      category: "Categoría",
      brand: "Marca",
      model: "Modelo",
      serialNumber: "Serie",
      status: "Estado",
      notes: "Notas",
    };
    const display = (data: Record<string, any> | null, key: string) =>
      key === "status"
        ? equipmentStates[data?.status as keyof typeof equipmentStates]
        : key === "roomId"
          ? data?.roomNumber
            ? `Hab. ${data.roomNumber}`
            : data?.roomId
              ? "Habitación"
              : "Sin habitación"
          : data?.[key] || "Sin indicar";
    return (
      <div>
        {Object.keys(fields)
          .filter((k) => before?.[k] !== after?.[k])
          .map((k) => (
            <p key={k} className="whitespace-pre-wrap break-words">
              {fields[k]}: {display(before, k)} → {display(after, k)}
            </p>
          ))}
      </div>
    );
  }
  const order = after || before;
  return (
    <div className="space-y-1">
      <p>
        {order?.order_code} · {order?.title}
      </p>
      {order?.status && (
        <p>
          {before?.status && after?.status && before.status !== after.status
            ? `${orderStates[before.status]} → `
            : ""}
          {orderStates[order.status] || order.status}
        </p>
      )}
      {order?.description && (
        <p className="whitespace-pre-wrap break-words">{order.description}</p>
      )}
      {order?.notes && (
        <p className="whitespace-pre-wrap break-words">{order.notes}</p>
      )}
      {order?.actual_cost != null && (
        <p>
          Costo registrado en la orden:{" "}
          {new Intl.NumberFormat("es-AR", {
            style: "currency",
            currency: "ARS",
          }).format(Number(order.actual_cost))}
        </p>
      )}
      {order?.completed_by && <p>Realizada por: {order.completed_by}</p>}
    </div>
  );
}
function EquipmentEditor({
  equipment,
  rooms,
  onClose,
}: {
  equipment: MaintenanceEquipment | null;
  rooms: Room[];
  onClose: () => void;
}) {
  const [form, setForm] = useState<EquipmentInput>(
    equipment
      ? (Object.fromEntries(
          Object.keys(empty).map((key) => [key, (equipment as any)[key]]),
        ) as EquipmentInput)
      : empty,
  );
  const { toast } = useToast();
  const set = (key: keyof EquipmentInput, value: string | null) =>
    setForm((previous) => ({ ...previous, [key]: value }));
  const save = useMutation({
    mutationFn: async () => {
      const parsed = equipmentInput.safeParse(form);
      if (!parsed.success) throw new Error(parsed.error.issues[0].message);
      return apiRequest(
        equipment ? "PUT" : "POST",
        `/api/maintenance/equipment${equipment ? `/${equipment.id}` : ""}`,
        {
          ...parsed.data,
          ...(equipment ? { version: equipment.version } : {}),
        },
      );
    },
    onSuccess: () => {
      invalidate();
      toast({ title: equipment ? "Ficha actualizada" : "Equipo registrado" });
      onClose();
    },
    onError: (e: Error) =>
      toast({
        title: "No se pudo guardar",
        description: errorMessage(e),
        variant: "destructive",
      }),
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose();
      }}
    >
      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {equipment
              ? `Editar ${equipment.code}`
              : "Nuevo equipo o instalación"}
          </DialogTitle>
          <DialogDescription>
            Completá el nombre y su ubicación. Los demás datos son opcionales.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="equipment-name">Nombre *</Label>
            <Input
              id="equipment-name"
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
              required
              maxLength={160}
              placeholder="Aire acondicionado, bomba, ascensor…"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="equipment-room">Habitación</Label>
              <select
                id="equipment-room"
                className={selectClass}
                value={form.roomId || ""}
                onChange={(e) => set("roomId", e.target.value || null)}
              >
                <option value="">Área común / sin habitación</option>
                {rooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    Hab. {r.roomNumber}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="equipment-location">Ubicación / sector</Label>
              <Input
                id="equipment-location"
                value={form.location || ""}
                onChange={(e) => set("location", e.target.value)}
                maxLength={250}
                placeholder="Terraza, sala de máquinas…"
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="equipment-category">Categoría</Label>
              <Input
                id="equipment-category"
                value={form.category || ""}
                onChange={(e) => set("category", e.target.value)}
                maxLength={100}
                placeholder="Climatización…"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="equipment-status">Estado del equipo</Label>
              <select
                id="equipment-status"
                className={selectClass}
                value={form.status}
                onChange={(e) => set("status", e.target.value)}
              >
                {Object.entries(equipmentStates).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <details
            open={
              !!equipment?.brand ||
              !!equipment?.model ||
              !!equipment?.serialNumber
            }
          >
            <summary className="cursor-pointer text-sm font-medium">
              Marca, modelo y número de serie
            </summary>
            <div className="grid gap-3 pt-3 sm:grid-cols-2">
              {(["brand", "model", "serialNumber"] as const).map((key) => (
                <div className="space-y-1" key={key}>
                  <Label htmlFor={`equipment-${key}`}>
                    {
                      {
                        brand: "Marca",
                        model: "Modelo",
                        serialNumber: "Número de serie",
                      }[key]
                    }
                  </Label>
                  <Input
                    id={`equipment-${key}`}
                    value={form[key] || ""}
                    onChange={(e) => set(key, e.target.value)}
                    maxLength={key === "serialNumber" ? 160 : 100}
                  />
                </div>
              ))}
            </div>
          </details>
          <div className="space-y-1">
            <Label htmlFor="equipment-notes">Notas de la ficha</Label>
            <Textarea
              id="equipment-notes"
              value={form.notes || ""}
              onChange={(e) => set("notes", e.target.value)}
              maxLength={4000}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={save.isPending}
              onClick={onClose}
            >
              Cancelar
            </Button>
            <Button disabled={save.isPending}>
              {save.isPending && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              Guardar ficha
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
function EquipmentOrderForm({
  equipment,
  onClose,
}: {
  equipment: MaintenanceEquipment;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(`Revisar ${equipment.name}`),
    [description, setDescription] = useState(""),
    [priority, setPriority] = useState("medium");
  const [requestId] = useState(() => crypto.randomUUID());
  const { toast } = useToast();
  const save = useMutation({
    mutationFn: () =>
      apiRequest(
        "POST",
        `/api/maintenance/equipment/${equipment.id}/work-orders`,
        { requestId, title, description, priority },
      ),
    onSuccess: () => {
      invalidate();
      toast({ title: "Orden creada y vinculada al equipo" });
      onClose();
    },
    onError: (e: Error) =>
      toast({
        title: "No se pudo crear la orden",
        description: errorMessage(e),
        variant: "destructive",
      }),
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Nueva orden para {equipment.code}</DialogTitle>
          <DialogDescription>
            {equipment.name} · {equipmentLocation(equipment)}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="equipment-order-title">Trabajo a realizar</Label>
            <Input
              id="equipment-order-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              maxLength={200}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="equipment-order-description">Detalles</Label>
            <Textarea
              id="equipment-order-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={4000}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="equipment-order-priority">Prioridad</Label>
            <select
              id="equipment-order-priority"
              className={selectClass}
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
            >
              {Object.entries({
                low: "Baja",
                medium: "Media",
                high: "Alta",
                urgent: "Urgente",
              }).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <p className="text-sm text-muted-foreground">
            Se crea pendiente, sin asignar. Podés continuar la gestión desde
            Órdenes de trabajo.
          </p>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={save.isPending}
              onClick={onClose}
            >
              Cancelar
            </Button>
            <Button disabled={save.isPending}>Crear orden</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
export function MaintenanceEquipmentTab({
  rooms,
  onOpenOrder,
}: {
  rooms: Room[];
  onOpenOrder: (id: string) => void;
}) {
  const { hasPermission } = useAuth();
  const canManage = !!hasPermission?.(EQUIPMENT_MANAGE),
    canCreateOrder = canManage && !!hasPermission?.(MAINTENANCE_REQUEST_CREATE);
  const [search, setSearch] = useState(""),
    [status, setStatus] = useState("active"),
    [selected, setSelected] = useState<string | null>(null);
  const [editor, setEditor] = useState<MaintenanceEquipment | null | undefined>(
      undefined,
    ),
    [orderEquipment, setOrderEquipment] = useState<MaintenanceEquipment | null>(
      null,
    );
  const list = useQuery<MaintenanceEquipment[]>({ queryKey: catalogKey });
  const detail = useQuery<EquipmentDetail>({
    queryKey: [...catalogKey, selected],
    enabled: !!selected,
  });
  const equipment = detail.data?.equipment;
  const filtered = (list.data || []).filter(
    (e) =>
      (status === "all" ||
        (status === "active" ? e.status !== "retired" : e.status === status)) &&
      [
        e.code,
        e.name,
        e.category,
        e.brand,
        e.model,
        e.serialNumber,
        equipmentLocation(e),
      ]
        .join(" ")
        .toLocaleLowerCase()
        .includes(search.toLocaleLowerCase()),
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Equipos e instalaciones</h2>
          <p className="text-sm text-muted-foreground">
            Fichas, ubicación e historial de trabajos de cada equipo.
          </p>
        </div>
        {canManage && (
          <Button onClick={() => setEditor(null)}>
            <Plus className="mr-2 h-4 w-4" />
            Nuevo equipo
          </Button>
        )}
      </div>
      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
          <Input
            aria-label="Buscar equipos"
            placeholder="Buscar equipo, código, serie o ubicación…"
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          aria-label="Filtrar equipos por estado"
          className={`${selectClass} w-auto`}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="active">Equipos vigentes</option>
          {Object.entries(equipmentStates).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
          <option value="all">Todos</option>
        </select>
      </div>
      {list.isLoading ? (
        <p role="status">Cargando equipos…</p>
      ) : list.isError ? (
        <div role="alert">
          No se pudieron cargar los equipos.{" "}
          <Button variant="outline" onClick={() => list.refetch()}>
            Reintentar
          </Button>
        </div>
      ) : !filtered.length ? (
        <Card>
          <CardContent className="py-10 text-center text-muted-foreground">
            <Wrench className="mx-auto mb-3 h-8 w-8" />
            <p>
              {list.data?.length
                ? "No hay equipos que coincidan con el filtro."
                : "Todavía no hay equipos registrados."}
            </p>
            {!list.data?.length && (
              <p className="mt-1 text-sm">
                Empezá por el nombre y la ubicación. Podés completar los demás
                datos después.
              </p>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((e) => (
            <button
              key={e.id}
              type="button"
              onClick={() => setSelected(e.id)}
              className="rounded-lg border bg-card p-4 text-left shadow-sm hover:border-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">{e.code}</span>
                <Badge variant="secondary">{equipmentStates[e.status]}</Badge>
              </div>
              <p className="font-semibold break-words">{e.name}</p>
              <p className="mt-1 text-sm text-muted-foreground break-words">
                {equipmentLocation(e)}
              </p>
              {e.category && (
                <p className="mt-2 text-xs text-muted-foreground">
                  {e.category}
                </p>
              )}
            </button>
          ))}
        </div>
      )}
      <Dialog
        open={!!selected}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      >
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {equipment
                ? `${equipment.code} · ${equipment.name}`
                : "Ficha del equipo"}
            </DialogTitle>
            <DialogDescription>
              {equipment
                ? equipmentLocation(equipment)
                : "Equipos e instalaciones"}
            </DialogDescription>
          </DialogHeader>
          {detail.isLoading ? (
            <p>Cargando ficha…</p>
          ) : detail.isError ? (
            <div role="alert">
              No se pudo cargar la ficha.{" "}
              <Button onClick={() => detail.refetch()}>Reintentar</Button>
            </div>
          ) : (
            equipment && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">
                    {equipmentStates[equipment.status]}
                  </Badge>
                  {canManage && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setEditor(equipment)}
                    >
                      Editar ficha
                    </Button>
                  )}
                  {canCreateOrder && equipment.status !== "retired" && (
                    <Button
                      size="sm"
                      onClick={() => setOrderEquipment(equipment)}
                    >
                      Nueva orden para este equipo
                    </Button>
                  )}
                </div>
                <dl className="grid gap-3 sm:grid-cols-2">
                  {[
                    ["Categoría", equipment.category],
                    [
                      "Marca / modelo",
                      [equipment.brand, equipment.model]
                        .filter(Boolean)
                        .join(" · "),
                    ],
                    ["Número de serie", equipment.serialNumber],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-sm text-muted-foreground">{label}</dt>
                      <dd className="break-words">{value || "Sin indicar"}</dd>
                    </div>
                  ))}
                </dl>
                {equipment.notes && (
                  <div>
                    <h3 className="font-medium">Notas</h3>
                    <p className="whitespace-pre-wrap break-words text-sm">
                      {equipment.notes}
                    </p>
                  </div>
                )}
                <section className="space-y-3">
                  <h3 className="font-semibold">
                    Órdenes vinculadas ({detail.data!.orders.length})
                  </h3>
                  {!detail.data!.orders.length && (
                    <p className="text-sm text-muted-foreground">
                      No hay órdenes vinculadas. También podés asociar una desde
                      el detalle de una orden existente.
                    </p>
                  )}
                  {detail.data!.orders.map((o) => (
                    <button
                      key={o.id}
                      onClick={() => {
                        setSelected(null);
                        onOpenOrder(o.id);
                      }}
                      className="w-full rounded-lg border p-3 text-left hover:border-primary"
                    >
                      <div className="flex flex-wrap justify-between gap-2">
                        <span className="font-medium">
                          {o.orderCode} · {o.title}
                        </span>
                        <Badge variant="outline">
                          {orderStates[o.status] || o.status}
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {formatHotelDateTime(o.reportedAt)} ·{" "}
                        {o.reportedBy || "Autor no registrado"}
                      </p>
                      {o.completedBy && (
                        <p className="text-xs">
                          Realizada por: {o.completedBy}
                        </p>
                      )}
                    </button>
                  ))}
                </section>
                <section className="space-y-3">
                  <h3 className="font-semibold">Historial del equipo</h3>
                  {detail.data!.events.map((event) => (
                    <div key={event.id} className="border-l-2 pl-4">
                      <p className="font-medium text-sm">
                        {eventLabels[event.kind] || "Actualización"}
                      </p>
                      <p className="mb-1 text-xs text-muted-foreground">
                        {formatHotelDateTime(event.createdAt)}
                        {event.actor ? ` · ${event.actor}` : ""}
                      </p>
                      <div className="text-sm text-muted-foreground">
                        <EventDetail event={event} />
                      </div>
                    </div>
                  ))}
                </section>
              </div>
            )
          )}
        </DialogContent>
      </Dialog>
      {editor !== undefined && (
        <EquipmentEditor
          key={editor?.id || "new"}
          equipment={editor}
          rooms={rooms}
          onClose={() => setEditor(undefined)}
        />
      )}
      {orderEquipment && (
        <EquipmentOrderForm
          equipment={orderEquipment}
          onClose={() => setOrderEquipment(null)}
        />
      )}
    </div>
  );
}
export function WorkOrderEquipment({ orderId }: { orderId: string }) {
  const { hasPermission } = useAuth();
  const canManage = !!hasPermission?.(EQUIPMENT_MANAGE);
  const { toast } = useToast();
  const currentKey = ["/api/maintenance/work-orders", orderId, "equipment"];
  const current = useQuery<MaintenanceEquipment | null>({
    queryKey: currentKey,
  });
  const list = useQuery<MaintenanceEquipment[]>({
    queryKey: catalogKey,
    enabled: canManage,
  });
  const mutation = useMutation({
    mutationFn: (equipmentId: string | null) =>
      apiRequest("PUT", `/api/maintenance/work-orders/${orderId}/equipment`, {
        equipmentId,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: currentKey });
      invalidate();
      toast({ title: "Vinculación actualizada" });
    },
    onError: (e: Error) =>
      toast({
        title: "No se pudo vincular",
        description: errorMessage(e),
        variant: "destructive",
      }),
  });
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <Label htmlFor="work-order-equipment">Equipo o instalación</Label>
      {current.isError ? (
        <p className="text-sm" role="alert">
          No se pudo consultar el equipo.{" "}
          <Button size="sm" variant="outline" onClick={() => current.refetch()}>
            Reintentar
          </Button>
        </p>
      ) : canManage ? (
        <>
          <select
            id="work-order-equipment"
            className={selectClass}
            disabled={
              current.isLoading ||
              list.isLoading ||
              list.isError ||
              mutation.isPending
            }
            value={current.data?.id || ""}
            onChange={(e) => mutation.mutate(e.target.value || null)}
          >
            <option value="">Sin equipo vinculado</option>
            {(list.data || [])
              .filter(
                (e) => e.status !== "retired" || e.id === current.data?.id,
              )
              .map((e) => (
                <option key={e.id} value={e.id}>
                  {e.code} · {e.name} · {equipmentLocation(e)}
                </option>
              ))}
          </select>
          {list.isError ? (
            <p role="alert" className="text-sm">
              No se pudo cargar el catálogo.{" "}
              <Button
                size="sm"
                variant="outline"
                onClick={() => list.refetch()}
              >
                Reintentar
              </Button>
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              La vinculación es opcional. Conserva la ubicación y los datos
              actuales de la orden.
            </p>
          )}
        </>
      ) : (
        <p className="text-sm">
          {current.isLoading
            ? "Consultando…"
            : current.data
              ? `${current.data.code} · ${current.data.name}`
              : "Sin equipo vinculado"}
        </p>
      )}
    </div>
  );
}
