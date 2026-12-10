import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUp,
  ArrowDown,
  SlidersHorizontal,
  RotateCcw,
  CalendarDays,
  GripVertical,
} from "lucide-react";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { useAuth } from "@/App";
import {
  DASHBOARD_CARDS,
  dashboardLayout,
  type DashboardCardId,
  type DashboardLayout,
} from "@shared/personalDashboard";
import { useHousekeepingDay } from "@/hooks/use-housekeeping-day";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  CardDescription,
} from "./ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "./ui/dialog";
import { Button } from "./ui/button";
import { Link } from "wouter";

async function request<T>(
  url: string,
  signal?: AbortSignal,
  body?: unknown,
): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  const timeout = window.setTimeout(abort, 12_000);
  const message =
    body === undefined
      ? "No se pudo consultar esta información."
      : "No se pudo confirmar el guardado. Conservamos tus cambios para reintentar.";
  try {
    const r = await fetch(url, {
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
      ...(body === undefined
        ? {}
        : {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
    });
    if (!r.ok) throw new Error(message);
    return await r.json();
  } catch (error) {
    if (controller.signal.aborted && !signal?.aborted) throw new Error(message);
    throw error;
  } finally {
    window.clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
  }
}
const endpoint = "/api/dashboard/personal";

function DashboardEditorRow({
  card,
  index,
  count,
  disabled,
  move,
  toggle,
}: {
  card: DashboardLayout["cards"][number];
  index: number;
  count: number;
  disabled: boolean;
  move: (index: number, delta: number) => void;
  toggle: (id: DashboardCardId, checked: boolean) => void;
}) {
  const info = DASHBOARD_CARDS.find((c) => c.id === card.id)!;
  const drag = useDraggable({ id: card.id, disabled });
  const drop = useDroppable({ id: card.id, disabled });
  return (
    <div
      ref={(node) => {
        drag.setNodeRef(node);
        drop.setNodeRef(node);
      }}
      data-dashboard-editor-card={card.id}
      className={`relative flex items-center gap-2 rounded-xl border p-3 ${drop.isOver && !drag.isDragging ? "bg-accent" : "bg-muted/20"}`}
      style={
        drag.transform
          ? {
              transform: `translate3d(${drag.transform.x}px, ${drag.transform.y}px, 0)`,
              zIndex: 1,
            }
          : undefined
      }
    >
      <Button
        type="button"
        variant="ghost"
        size="icon"
        disabled={disabled}
        className="shrink-0 cursor-grab touch-none active:cursor-grabbing"
        {...drag.listeners}
        {...drag.attributes}
        aria-label={`Arrastrar ${info.label}`}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            move(index, event.key === "ArrowUp" ? -1 : 1);
          }
        }}
      >
        <GripVertical className="h-4 w-4" />
      </Button>
      <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          checked={card.visible}
          className="mt-1 h-4 w-4"
          onChange={(event) => toggle(card.id, event.target.checked)}
        />
        <span>
          <span className="block text-sm font-medium">{info.label}</span>
          <span className="block text-xs text-muted-foreground">
            {info.description}
          </span>
        </span>
      </label>
      <div className="flex shrink-0 gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={disabled || index === 0}
          aria-label={`Subir ${info.label}`}
          onClick={() => move(index, -1)}
        >
          <ArrowUp className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={disabled || index === count - 1}
          aria-label={`Bajar ${info.label}`}
          onClick={() => move(index, 1)}
        >
          <ArrowDown className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
export function usePersonalDashboard() {
  const { user, hasPermission } = useAuth();
  const queryKey = ["personal-dashboard-layout", user?.id, user?.role];
  const q = useQuery<DashboardLayout>({
    queryKey,
    queryFn: ({ signal }) => request(endpoint, signal),
    enabled: !!user && hasPermission("sidebar:/"),
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const layout = dashboardLayout(q.data, user?.role ?? "", hasPermission);
  const allowed = hasPermission("sidebar:/");
  const ready = !allowed || !q.isPending;
  return {
    layout,
    ready,
    allowed,
    queryKey,
    error: q.isError,
    visible: (id: DashboardCardId) =>
      ready && layout.cards.some((c) => c.id === id && c.visible),
  };
}
export function useDashboardCardQuery<T>(
  card: DashboardCardId,
  enabled: boolean,
) {
  const { user } = useAuth();
  const day = useHousekeepingDay();
  return useQuery<T>({
    queryKey: ["personal-dashboard-data", user?.id, user?.role, card, day],
    queryFn: ({ signal }) => request(`${endpoint}/data/${card}`, signal),
    enabled: !!user && enabled,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 30_000,
  });
}

export function DashboardEditor({
  personal,
}: {
  personal: ReturnType<typeof usePersonalDashboard>;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(personal.layout);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (body: DashboardLayout | { reset: true }) =>
      request<DashboardLayout>(endpoint, undefined, body),
    onSuccess: (data) => {
      qc.setQueryData(personal.queryKey, data);
      setOpen(false);
    },
  });
  // Permissions may change while the editor is open. Remove revoked cards now.
  const allowedIds = personal.layout.cards.map((c) => c.id).join(",");
  useEffect(() => {
    setDraft((old) => ({
      ...old,
      cards: old.cards.filter((c) => allowedIds.split(",").includes(c.id)),
    }));
  }, [allowedIds]);
  const move = (index: number, delta: number) =>
    setDraft((old) => {
      if (
        index < 0 ||
        index + delta < 0 ||
        index >= old.cards.length ||
        index + delta >= old.cards.length
      )
        return old;
      const cards = [...old.cards];
      [cards[index], cards[index + delta]] = [
        cards[index + delta],
        cards[index],
      ];
      return { ...old, cards };
    });
  const toggle = (id: DashboardCardId, checked: boolean) =>
    setDraft((old) => ({
      ...old,
      cards: old.cards.map((card) =>
        card.id === id ? { ...card, visible: checked } : card,
      ),
    }));
  if (!personal.allowed) return null;
  return (
    <>
      <Button
        variant="outline"
        className="min-h-10 gap-2 rounded-xl"
        disabled={!personal.ready || save.isPending}
        onClick={() => {
          setDraft(personal.layout);
          save.reset();
          setOpen(true);
        }}
      >
        <SlidersHorizontal className="h-4 w-4" />
        Personalizar mi dashboard
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[92dvh] w-[96vw] max-w-2xl flex-col gap-0 overflow-hidden rounded-2xl p-0 [&>button:last-child]:hidden">
          <DialogHeader className="shrink-0 border-b p-5 text-left">
            <DialogTitle>Tu dashboard, a tu manera</DialogTitle>
            <DialogDescription>
              Elegí qué ver y en qué orden. Se guarda para tu usuario en todos
              tus dispositivos. Arrastrá desde el control de puntos o usá las
              flechas para ordenar.
            </DialogDescription>
          </DialogHeader>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            accessibility={{
              screenReaderInstructions: {
                draggable:
                  "Usá las flechas arriba y abajo en el control de puntos o los botones Subir y Bajar de cada bloque.",
              },
            }}
            onDragEnd={({ active, over }) => {
              if (save.isPending || !over || active.id === over.id) return;
              setDraft((old) => {
                const from = old.cards.findIndex((c) => c.id === active.id),
                  to = old.cards.findIndex((c) => c.id === over.id);
                if (from < 0 || to < 0) return old;
                const cards = [...old.cards],
                  [card] = cards.splice(from, 1);
                cards.splice(to, 0, card);
                return { ...old, cards };
              });
            }}
          >
            <div
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
              data-testid="dashboard-editor-scroll"
            >
              <fieldset
                disabled={save.isPending}
                className="min-w-0 space-y-2 p-4"
              >
                {draft.cards.map((card, index) => (
                  <DashboardEditorRow
                    key={card.id}
                    card={card}
                    index={index}
                    count={draft.cards.length}
                    disabled={save.isPending}
                    move={move}
                    toggle={toggle}
                  />
                ))}
              </fieldset>
            </div>
          </DndContext>
          <div
            className="shrink-0 space-y-3 border-t bg-background p-4"
            data-testid="dashboard-editor-footer"
          >
            {save.error && (
              <p role="alert" className="text-sm text-destructive">
                {save.error.message}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                variant="ghost"
                className="gap-2"
                disabled={save.isPending}
                onClick={() => save.mutate({ reset: true })}
              >
                <RotateCcw className="h-4 w-4" />
                Restaurar distribución inicial
              </Button>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => setOpen(false)}>
                  {save.isPending ? "Seguir trabajando" : "Cancelar"}
                </Button>
                <Button
                  disabled={save.isPending}
                  onClick={() => save.mutate(draft)}
                >
                  {save.isPending ? "Guardando…" : "Guardar"}
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ServiceDashboardCard({ area }: { area: "restaurant" | "spa" }) {
  const q = useDashboardCardQuery<
    {
      id: string;
      guestName: string;
      guestLastName?: string;
      partySize?: number;
      reservationTime?: string;
      startTime?: string;
      status: string;
      treatment?: { name: string };
    }[]
  >(area, true);
  const restaurant = area === "restaurant";
  const title = restaurant
    ? "Reservas de Restaurant · Hoy"
    : "Agenda de SPA · Hoy";
  const items = Array.isArray(q.data) ? q.data : [];
  return (
    <Card
      className="h-full rounded-2xl"
      data-testid={`dashboard-service-${area}`}
    >
      <CardHeader>
        <div className="flex items-start justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-lg">
              <CalendarDays className="h-5 w-5 text-primary" />
              {title}
            </CardTitle>
            <CardDescription className="mt-2">
              {q.isPending
                ? "Consultando…"
                : q.isError
                  ? "Información no disponible"
                  : `${items.length} ${restaurant ? "reservas registradas" : "turnos registrados"}`}
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" asChild>
            <Link href={`/${area}`}>
              Abrir {restaurant ? "Restaurant" : "SPA"}
            </Link>
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {q.isError ? (
          <div role="alert" className="text-sm">
            <p>No se pudo consultar esta tarjeta.</p>
            <Button variant="ghost" onClick={() => void q.refetch()}>
              Reintentar
            </Button>
          </div>
        ) : !q.isPending && !items.length ? (
          <p className="text-sm text-muted-foreground">
            No hay registros para hoy.
          </p>
        ) : (
          <ul className="divide-y">
            {items.slice(0, 8).map((item) => (
              <li
                key={item.id}
                className="flex items-start justify-between gap-3 py-3 text-sm"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium">
                    {restaurant
                      ? item.guestName
                      : `${item.guestLastName ?? ""} ${item.guestName ?? ""}`.trim() ||
                        "Cliente"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {restaurant
                      ? `${item.partySize ?? ""} personas`
                      : (item.treatment?.name ?? "Turno de SPA")}{" "}
                    ·{" "}
                    {(
                      {
                        pending: "Pendiente",
                        confirmed: "Confirmado",
                        check_in: "Presente",
                        seated: "En mesa",
                        in_progress: "En curso",
                        completed: "Finalizado",
                        cancelled: "Cancelado",
                        no_show: "No se presentó",
                        historical: "Histórico",
                      } as Record<string, string>
                    )[item.status] ?? item.status}
                  </p>
                </div>
                <span className="shrink-0 font-medium tabular-nums">
                  {String(item.reservationTime ?? item.startTime ?? "").slice(
                    0,
                    5,
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
        {items.length > 8 && (
          <p className="mt-2 text-xs text-muted-foreground">
            Abrí el módulo para consultar todos los registros y sus estados.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
