import {
  loadRestaurantRecovery,
  saveRestaurantRecovery,
  bookingTarget,
  isFinancialAttempt,
  attemptTitle,
  type RestaurantEventAttempt as Pending,
  type RestaurantEventRecovery,
} from "@/lib/restaurant-event-recovery";
import {
  useRef,
  useState,
  useEffect,
  useId,
  isValidElement,
  cloneElement,
} from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import {
  CheckCircle2,
  CalendarDays,
  ChevronLeft,
  ChevronDown,
  Plus,
  Printer,
  Users,
  UtensilsCrossed,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/App";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { apiRequest, parseApiError } from "@/lib/queryClient";
import { printRestaurantEventReservations } from "@/lib/restaurant-event-print";
import { useToast } from "@/hooks/use-toast";
import { getArgentinaToday, toArgentinaDateStr } from "@/lib/utils";
import {
  RestaurantEventProductSelect,
  type RestaurantEventProduct,
} from "./restaurant-event-product-select";

export function RestaurantEvents(props: {
  onOpenOrder: (id: string) => Promise<void>;
}) {
  const { user } = useAuth();
  return user?.id ? (
    <RestaurantEventsWorkspace key={user.id} {...props} />
  ) : null;
}
function SavedAttemptDetails({ attempt }: { attempt: Pending }) {
  const labels: Record<string, string> = {
    guestName: "Nombre",
    guestPhone: "Teléfono",
    guestEmail: "Correo",
    adults: "Adultos",
    children: "Niños",
    notes: "Observaciones",
    amount: "Importe",
    method: "Medio de pago",
    receiptType: "Comprobante",
    dni: "Documento",
    reason: "Motivo",
    name: "Evento",
    description: "Qué incluye",
    date: "Fecha",
    time: "Desde",
    endTime: "Hasta",
    capacity: "Capacidad",
    adultPrice: "Precio adulto",
    childPrice: "Precio infantil",
  };
  const values = Object.entries(attempt.data).filter(
    ([k, v]) => labels[k] && v !== "" && v != null,
  );
  return (
    <dl className="mt-2 grid min-w-0 gap-2 text-sm">
      {values.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{labels[k]}</dt>
          <dd className="whitespace-pre-wrap break-words">
            {k === "amount"
              ? new Intl.NumberFormat("es-AR", {
                  style: "currency",
                  currency: "ARS",
                }).format(Number(v))
              : String(v)}
          </dd>
        </div>
      ))}
    </dl>
  );
}
type Row = Record<string, any>;
const root = "/api/restaurant/events";
const peso = (value: unknown) =>
  new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency: "ARS",
    maximumFractionDigits: 2,
  }).format(Number(value || 0));
const day = (value: string) => {
  const date = value?.includes("T")
    ? toArgentinaDateStr(new Date(value))
    : value;
  return date?.split("-").reverse().join("/");
};
const selectClass =
  "h-10 w-full rounded-xl border border-input bg-background px-3 text-sm";
const emptyEvent = () => ({
  name: "",
  description: "",
  date: getArgentinaToday(),
  time: "20:00",
  endTime: "02:00",
  capacity: "",
  adultPrice: "",
  childPrice: "0",
  areaId: "",
  menu: [] as Row[],
});
const emptyBooking = () => ({
  guestName: "",
  guestPhone: "",
  guestEmail: "",
  adults: "2",
  children: "0",
  notes: "",
});
function RestaurantEventsWorkspace({
  onOpenOrder,
}: {
  onOpenOrder: (id: string) => Promise<void>;
}) {
  const queryClient = useQueryClient(),
    { toast } = useToast();
  const [eventId, setEventId] = useState(""),
    [mode, setMode] = useState<
      "event" | "booking" | "advance" | "tables" | "cancel" | null
    >(null),
    [selected, setSelected] = useState<Row | null>(null);
  const [event, setEvent] = useState(emptyEvent),
    [guest, setGuest] = useState(emptyBooking),
    [advance, setAdvance] = useState({
      amount: "",
      method: "efectivo",
      receiptType: "ticket",
      dni: "",
      notes: "",
    }),
    [tableIds, setTableIds] = useState<string[]>([]),
    [reason, setReason] = useState("");
  const [product, setProduct] = useState(""),
    [audience, setAudience] = useState("all"),
    [quantity, setQuantity] = useState("1");
  const [cancelledOpen, setCancelledOpen] = useState(false);
  const [expandedBookingId, setExpandedBookingId] = useState("");
  const cancelledListId = useId();
  const [loadingBooking, setLoadingBooking] = useState(false);
  const [printing, setPrinting] = useState(false);
  const printRead = useRef(false);
  const bookingRead = useRef(false);
  const { user } = useAuth();
  const userId = user!.id;
  const [recovery, setRecovery] = useState<RestaurantEventRecovery>(() =>
    loadRestaurantRecovery(userId),
  );
  const ledger = useRef(recovery),
    restoredDraft = useRef<string | null>(null),
    formNavigation = useRef(0),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const [targetNames, setTargetNames] = useState<Record<string, string>>({});
  const [checking, setChecking] = useState(false),
    [recoveryMessage, setRecoveryMessage] = useState("");
  const [checkMessages, setCheckMessages] = useState<Record<string, string>>(
    {},
  );
  const persist = (state: RestaurantEventRecovery) => {
    if (!alive.current) return;
    saveRestaurantRecovery(userId, state);
    ledger.current = state;
    setRecovery(state);
  };
  const remember = (p: Pending) =>
    persist({
      ...ledger.current,
      pending: [...ledger.current.pending.filter((x) => x.id !== p.id), p],
    });
  const finish = (p: Pending, draft = false) => {
    const state = ledger.current;
    if (!state.pending.some((x) => x.id === p.id)) return;
    persist({
      pending: state.pending.filter((x) => x.id !== p.id),
      drafts: draft
        ? [...state.drafts.filter((x) => x.id !== p.id), p]
        : state.drafts.filter((x) => x.id !== p.id),
    });
  };
  const events = useQuery<Row[]>({
    queryKey: [root],
    queryFn: async () => {
      const r = await apiRequest("GET", root);
      return r.json();
    },
  });
  const catalog = useQuery<{ areas: Row[]; items: RestaurantEventProduct[] }>({
    queryKey: [root, "catalog"],
    queryFn: async () => {
      const r = await apiRequest("GET", root + "/catalog");
      return r.json();
    },
    staleTime: 60000,
  });
  const detail = useQuery<{ event: Row; bookings: Row[]; tables: Row[] }>({
    queryKey: [root, eventId],
    queryFn: async () => {
      const r = await apiRequest("GET", root + "/" + eventId);
      return r.json();
    },
    enabled: !!eventId,
    refetchInterval: 30000,
  });
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: [root] }),
      queryClient.invalidateQueries({ queryKey: ["/api/restaurant/tables"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/restaurant/orders"] }),
    ]);
  };
  const inspect = async (p: Pending) => {
    const r = await apiRequest("GET", root + "/operations/" + p.id);
    const v = await r.json();
    if (!["completed", "not_found", "retired"].includes(v.status))
      throw Error("No se pudo confirmar el estado del intento.");
    return v;
  };
  const settle = async (p: Pending, retire = false) => {
    let v = await inspect(p);
    if (v.status === "not_found" && retire) {
      const r = await apiRequest(
        "POST",
        root + "/operations/" + p.id + "/retire",
        {},
      );
      v = await r.json();
    }
    if (v.status === "completed") {
      finish(p);
      setRecoveryMessage(
        attemptTitle(p) +
          " ya estaba registrado. Se recuperó el resultado sin volver a ejecutar la operación.",
      );
      await refresh();
      if (mode === "advance" && selected?.reservation_id === bookingTarget(p)) {
        const current = queryClient.getQueryData<{ bookings: Row[] }>([
          root,
          p.eventId,
        ]);
        const updated = current?.bookings.find(
          (b) => b.reservation_id === selected.reservation_id,
        );
        if (updated) setSelected(updated);
      }
    } else if (v.status === "retired") {
      finish(p, true);
      setRecoveryMessage(
        "El intento no se ejecutó. Conservamos todos sus datos en Borradores recuperados.",
      );
    } else
      setCheckMessages((x) => ({
        ...x,
        [p.id]:
          "No figura guardado. Podés recuperar sus datos para revisarlos sin ejecutar la operación.",
      }));
    return v;
  };
  const checkAttempt = async (p: Pending) => {
    setChecking(true);
    try {
      await settle(p);
    } catch (e) {
      setCheckMessages((x) => ({ ...x, [p.id]: parseApiError(e) }));
    } finally {
      setChecking(false);
    }
  };
  useEffect(() => {
    let live = true;
    (async () => {
      for (const p of ledger.current.pending) {
        if (!live) break;
        try {
          if (!p.targetName && bookingTarget(p) && p.eventId) {
            const r = await apiRequest("GET", root + "/" + p.eventId);
            const d = await r.json();
            const b = d.bookings?.find(
              (b: Row) => b.reservation_id === bookingTarget(p),
            );
            if (live && b)
              setTargetNames((x) => ({ ...x, [p.id]: b.guestName }));
          }
        } catch {}
        try {
          if (live) await settle(p);
        } catch {}
      }
    })();
    return () => {
      live = false;
    };
  }, [userId]);
  const mutation = useMutation({
    mutationFn: async ({
      method,
      path,
      data,
      retry,
      draftId,
    }: {
      method: string;
      path: string;
      data: Row;
      retry?: Pending;
      draftId?: string;
    }) => {
      formNavigation.current++;
      const signature = JSON.stringify({ method, path, data });
      let work =
        retry || ledger.current.pending.find((p) => p.signature === signature);
      if (!work && isFinancialAttempt({ path })) {
        for (const p of [...ledger.current.pending].filter(
          (p) => bookingTarget(p) === bookingTarget({ path }),
        )) {
          const v = await settle(p, true);
          if (v.status === "completed") return { recoveredBeforeSubmit: true };
          if (v.status !== "retired")
            throw Error(
              "Falta confirmar un intento de esta reserva. Sus datos están conservados; las demás reservas siguen disponibles.",
            );
        }
      }
      if (!work)
        work = {
          signature,
          id: crypto.randomUUID(),
          method,
          path,
          data,
          eventId,
          targetName:
            detail.data?.bookings.find(
              (b) => b.reservation_id === bookingTarget({ path }),
            )?.guestName ||
            data.guestName ||
            selected?.guestName,
        };
      remember(work);
      try {
        const response = await apiRequest(work.method, root + work.path, {
          ...work.data,
          operationId: work.id,
        });
        return {
          ...(await response.json()),
          completedAttempt: work,
          completedDraftId: draftId,
        };
      } catch (e) {
        // Even a 4xx can follow a committed collection whose document failed.
        // Inspect before releasing the request identifier or sending another.
        try {
          const v = await settle(work, /^4\d\d:/.test((e as Error).message));
          if (v.status === "completed")
            return {
              ...v.result,
              completedAttempt: work,
              completedDraftId: draftId,
            };
        } catch {}
        throw e;
      }
    },
    onSuccess: async (result) => {
      if (result.recoveredBeforeSubmit) {
        toast({
          title: "El intento anterior ya se guardó",
          description:
            "Revisá los anticipos y el saldo actualizado. Conservamos lo escrito en el formulario para que decidas si corresponde otro anticipo.",
        });
        return;
      }
      const completed = result.completedAttempt as Pending | undefined;
      if (completed) {
        finish(completed);
        if (result.completedDraftId) {
          const id = result.completedDraftId;
          persist({
            ...ledger.current,
            drafts: ledger.current.drafts.filter((p) => p.id !== id),
          });
          restoredDraft.current = null;
        }
      }
      if (completed?.eventId) setEventId(completed.eventId);
      if (completed?.path === "" && result.id) setEventId(result.id);
      await refresh();
      setMode(null);
      if (result.orderId) await onOpenOrder(result.orderId);
      else if (mode === "event") setEventId(result.id);
      toast({
        title:
          result.documentStatus === "pending"
            ? "Anticipo registrado · comprobante pendiente"
            : "Guardado",
        description: result.message,
      });
    },
    onError: (e: Error) =>
      toast({
        title: "No se pudo completar",
        description: parseApiError(e),
        variant: "destructive",
      }),
  });
  const retryDocument = useMutation({
    mutationFn: async (id: string) => {
      const r = await apiRequest(
        "POST",
        root + "/advances/" + id + "/document",
        {},
      );
      return r.json();
    },
    onSuccess: async (result) => {
      await refresh();
      toast({
        title:
          result.documentStatus === "completed"
            ? "Comprobante completado"
            : "Comprobante pendiente",
        description: result.message,
      });
    },
    onError: (e: Error) =>
      toast({
        title: "No se pudo completar",
        description: parseApiError(e),
        variant: "destructive",
      }),
  });
  const retryFinalDocument = useMutation({
    mutationFn: async (id: string) => {
      const response = await apiRequest(
        "POST",
        root + "/orders/" + id + "/document",
        {},
      );
      return response.json();
    },
    onSuccess: async (result) => {
      await refresh();
      toast({
        title:
          result.documentStatus === "completed"
            ? "Comprobante completado"
            : "Comprobante pendiente",
        description: result.message,
      });
    },
    onError: (e: Error) =>
      toast({
        title: "No se pudo completar",
        description: parseApiError(e),
        variant: "destructive",
      }),
  });
  const open = async (
    value: typeof mode,
    booking?: Row,
    alreadyRead = false,
  ) => {
    if (bookingRead.current) return;
    formNavigation.current++;
    restoredDraft.current = null;
    if (value === "booking" && booking && !alreadyRead) {
      bookingRead.current = true;
      setLoadingBooking(true);
      try {
        const result = await detail.refetch();
        if (result.error) throw result.error;
        const current = result.data?.bookings.find(
          (b) => b.reservation_id === booking!.reservation_id,
        );
        if (!current)
          throw Error("No se encontró la reserva. Actualizá el evento.");
        booking = current;
      } catch (error) {
        toast({
          title: "No se pudo abrir la reserva",
          description: parseApiError(error),
          variant: "destructive",
        });
        return;
      } finally {
        bookingRead.current = false;
        setLoadingBooking(false);
      }
    }
    setSelected(booking || null);
    setMode(value);
    if (value === "event") {
      setProduct("");
      setEvent(
        booking
          ? {
              name: booking.name,
              description: booking.includes,
              date: booking.date,
              time: booking.time,
              endTime: booking.endTime,
              capacity: String(booking.capacity),
              adultPrice: booking.adult_price,
              childPrice: booking.child_price,
              areaId: booking.area_id,
              menu: booking.menu,
            }
          : emptyEvent(),
      );
    }
    if (value === "booking")
      setGuest(
        booking
          ? {
              guestName: booking.guestName || "",
              guestPhone: booking.phone || "",
              guestEmail: booking.email || "",
              adults: String(booking.adults),
              children: String(booking.children),
              notes: booking.notes || "",
            }
          : emptyBooking(),
      );
    if (value === "advance")
      setAdvance({
        amount: "",
        method: "efectivo",
        receiptType: "ticket",
        dni: "",
        notes: "",
      });
    if (value === "tables")
      setTableIds(booking?.tables.map((t: Row) => t.id) || []);
    if (value === "cancel") setReason("");
  };
  const recoverDraft = async (p: Pending, alreadyDraft = false) => {
    const navigation = formNavigation.current;
    setChecking(true);
    try {
      if (!alreadyDraft) {
        const v = await settle(p, true);
        if (v.status === "completed") return;
        if (v.status !== "retired")
          throw Error(
            "No se pudo liberar el intento todavía. Los datos siguen conservados.",
          );
      }
      const target = bookingTarget(p);
      let b: Row | undefined;
      if (target) {
        const response = await apiRequest("GET", root + "/" + p.eventId);
        const current = await response.json();
        b = current.bookings.find((b: Row) => b.reservation_id === target);
        if (!b)
          throw Error(
            "La reserva ya no está disponible. Conservamos el borrador para consultar sus datos.",
          );
      }
      if (formNavigation.current !== navigation) {
        toast({
          title: "Borrador conservado",
          description:
            "Terminá el formulario actual; los datos recuperados siguen disponibles sin reemplazar lo escrito.",
        });
        return;
      }
      setEventId(p.eventId);
      if (p.path.endsWith("/start")) {
        setExpandedBookingId(target || "");
        setRecoveryMessage(
          "Datos recuperados. Abrí la reserva y revisá su estado antes de iniciar el servicio.",
        );
        return;
      }
      const kind = p.path.endsWith("/advances")
        ? "advance"
        : p.path.endsWith("/tables")
          ? "tables"
          : p.path.endsWith("/cancel")
            ? "cancel"
            : target || p.path.endsWith("/bookings")
              ? "booking"
              : "event";
      await open(kind, b, true);
      restoredDraft.current = p.id;
      if (kind === "advance")
        setAdvance({
          amount: String(p.data.amount || ""),
          method: p.data.method || "efectivo",
          receiptType: p.data.receiptType || "ticket",
          dni: p.data.dni || "",
          notes: p.data.notes || "",
        });
      if (kind === "booking")
        setGuest({
          ...emptyBooking(),
          ...p.data,
          adults: String(p.data.adults),
          children: String(p.data.children),
        });
      if (kind === "tables") setTableIds(p.data.tableIds || []);
      if (kind === "cancel") setReason(p.data.reason || "");
      if (kind === "event") {
        setSelected(p.path ? { event_id: p.path.slice(1) } : null);
        setEvent({
          ...p.data,
          capacity: String(p.data.capacity),
          adultPrice: String(p.data.adultPrice),
          childPrice: String(p.data.childPrice),
        } as ReturnType<typeof emptyEvent>);
      }
    } catch (e) {
      toast({
        title: "Los datos siguen conservados",
        description: parseApiError(e),
        variant: "destructive",
      });
    } finally {
      setChecking(false);
    }
  };
  const submit = () => {
    if (mode === "event")
      mutation.mutate({
        draftId: restoredDraft.current || undefined,
        method: selected?.event_id ? "PATCH" : "POST",
        path: selected?.event_id ? "/" + selected.event_id : "",
        data: {
          ...event,
          capacity: Number(event.capacity),
          adultPrice: event.adultPrice.replace(",", "."),
          childPrice: event.childPrice.replace(",", "."),
          menu: event.menu,
        },
      });
    if (mode === "booking")
      mutation.mutate({
        draftId: restoredDraft.current || undefined,
        method: selected ? "PATCH" : "POST",
        path: selected
          ? "/bookings/" + selected.reservation_id
          : "/" + eventId + "/bookings",
        data: {
          ...guest,
          ...(selected ? { expectedVersion: selected.editVersion } : {}),
          adults: Number(guest.adults),
          children: Number(guest.children),
        },
      });
    if (mode === "advance" && selected)
      mutation.mutate({
        draftId: restoredDraft.current || undefined,
        method: "POST",
        path: "/bookings/" + selected.reservation_id + "/advances",
        data: { ...advance, amount: advance.amount.replace(",", ".") },
      });
    if (mode === "tables" && selected)
      mutation.mutate({
        draftId: restoredDraft.current || undefined,
        method: "PATCH",
        path: "/bookings/" + selected.reservation_id + "/tables",
        data: { tableIds },
      });
    if (mode === "cancel" && selected)
      mutation.mutate({
        draftId: restoredDraft.current || undefined,
        method: "POST",
        path: "/bookings/" + selected.reservation_id + "/cancel",
        data: { reason },
      });
  };
  const e = detail.data?.event,
    bookings = detail.data?.bookings || [],
    items = catalog.data?.items || [],
    busy =
      mutation.isPending ||
      retryDocument.isPending ||
      retryFinalDocument.isPending ||
      loadingBooking;
  const activeBookings = bookings.filter((b) => b.status !== "cancelled");
  const cancelledBookings = bookings.filter((b) => b.status === "cancelled");
  const capacityBelowBookings =
    mode === "event" &&
    !!selected &&
    Number(event.capacity) < Number(e?.persons || 0);
  const canEditGuestCount =
    !selected ||
    (selected.status === "confirmed" &&
      !selected.orderId &&
      e?.status === "confirmed" &&
      (e.endDate || e.date) >= getArgentinaToday());
  const guestCountChanged =
    !!selected &&
    (Number(guest.adults) !== selected.adults ||
      Number(guest.children) !== selected.children);
  const bookingTotal =
    selected && !guestCountChanged
      ? Number(selected.contracted_total)
      : Number(guest.adults) *
          Number(selected?.adult_price ?? e?.adult_price ?? 0) +
        Number(guest.children) *
          Number(selected?.child_price ?? e?.child_price ?? 0);
  const bookingCredit =
    canEditGuestCount && guestCountChanged
      ? Math.max(0, Number(selected?.advances || 0) - bookingTotal)
      : 0;
  const assignedCapacity =
    selected?.tables?.reduce(
      (sum: number, t: Row) => sum + Number(t.capacity || 0),
      0,
    ) || 0;
  const error = events.error || catalog.error || detail.error;
  return (
    <section className="space-y-5" data-testid="restaurant-events">
      <div className="rounded-3xl bg-gradient-to-br from-blue-950 via-blue-900 to-sky-800 p-5 text-white shadow-sm sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="mb-2 flex items-center gap-2 text-sm text-sky-100">
              <CalendarDays className="h-4 w-4" />
              Restaurant · Eventos propios
            </div>
            <h2 className="text-2xl font-semibold">
              {e?.name || "Evento restaurant"}
            </h2>
            <p className="mt-2 max-w-2xl text-sm text-sky-100">
              {e
                ? `${day(e.date)} · ${e.time} a ${e.endTime} · ${e.areaName}`
                : "Organizá cada fecha, sus reservas y las mesas. Las señas acompañan a la reserva."}
            </p>
          </div>
          {eventId ? (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                disabled={loadingBooking}
                onClick={() => {
                  setEventId("");
                  setCancelledOpen(false);
                  setExpandedBookingId("");
                  setSelected(null);
                }}
              >
                <ChevronLeft className="mr-1 h-4 w-4" />
                Eventos
              </Button>
              <Button
                variant="secondary"
                disabled={loadingBooking || !e || printing}
                onClick={async () => {
                  if (printRead.current) return;
                  printRead.current = true;
                  setPrinting(true);
                  try {
                    await printRestaurantEventReservations(eventId);
                  } catch (error) {
                    toast({
                      title: "No se pudo preparar la planilla",
                      description: parseApiError(error),
                      variant: "destructive",
                    });
                  } finally {
                    printRead.current = false;
                    if (alive.current) setPrinting(false);
                  }
                }}
              >
                <Printer className="mr-1 h-4 w-4" />
                {printing ? "Preparando planilla…" : "Imprimir detalle"}
              </Button>
              <Button
                variant="secondary"
                onClick={() => open("event", e)}
                disabled={loadingBooking || !e}
              >
                Editar evento
              </Button>
              <Button
                onClick={() => open("booking")}
                disabled={loadingBooking || !e || e.status !== "confirmed"}
                className="bg-white text-blue-950 hover:bg-sky-50"
              >
                <Plus className="mr-1 h-4 w-4" />
                Nueva reserva
              </Button>
            </div>
          ) : (
            <Button
              onClick={() => open("event")}
              className="bg-white text-blue-950 hover:bg-sky-50"
            >
              <Plus className="mr-1 h-4 w-4" />
              Crear evento
            </Button>
          )}
        </div>
      </div>
      {loadingBooking && <p role="status">Actualizando datos de la reserva…</p>}
      {recoveryMessage && (
        <p
          role="status"
          className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950 dark:bg-blue-950/30 dark:text-blue-100"
        >
          {recoveryMessage}
        </p>
      )}
      {recovery.pending.map((p) => (
        <div
          key={p.id}
          className="space-y-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950 dark:bg-amber-950 dark:text-amber-100"
        >
          <p className="font-semibold">
            Envío por confirmar · {attemptTitle(p)}
          </p>
          <p className="text-sm">
            {p.targetName ||
              targetNames[p.id] ||
              p.data.guestName ||
              "Reserva del evento"}{" "}
            · Conservamos los datos originales. Podés seguir consultando y
            editando reservas.
          </p>
          <details className="text-sm">
            <summary className="cursor-pointer">Ver datos conservados</summary>
            <SavedAttemptDetails attempt={p} />
          </details>
          {checkMessages[p.id] && (
            <p role="status" className="text-sm">
              {checkMessages[p.id]}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={busy || checking}
              onClick={() => void checkAttempt(p)}
            >
              Consultar resultado
            </Button>
            <Button
              variant="outline"
              disabled={busy || checking}
              onClick={() => void recoverDraft(p)}
            >
              Recuperar para revisar
            </Button>
            <Button
              variant="outline"
              disabled={busy || checking}
              onClick={() =>
                mutation.mutate({
                  method: p.method,
                  path: p.path,
                  data: p.data,
                  retry: p,
                })
              }
            >
              Reintentar envío original
            </Button>
          </div>
          <p className="text-xs">
            Consultar solo lee el resultado. Reintentar puede completar el envío
            original con el mismo identificador, sin duplicarlo.
          </p>
        </div>
      ))}
      {recovery.drafts.length > 0 && (
        <details className="rounded-2xl border bg-muted/30 p-4" open>
          <summary className="cursor-pointer font-medium">
            Borradores recuperados · {recovery.drafts.length}
          </summary>
          <p className="mt-2 text-sm text-muted-foreground">
            Estos envíos no se ejecutaron. Sus datos están conservados para
            revisar y guardar cuando corresponda.
          </p>
          {recovery.drafts.map((p) => (
            <div
              key={p.id}
              className="mt-3 space-y-2 rounded-xl border bg-background p-3"
            >
              <p className="font-medium">
                {attemptTitle(p)} ·{" "}
                {p.targetName ||
                  targetNames[p.id] ||
                  p.data.guestName ||
                  "Reserva del evento"}
              </p>
              <details className="text-sm">
                <summary>Ver datos conservados</summary>
                <SavedAttemptDetails attempt={p} />
              </details>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={busy || checking}
                  onClick={() => void recoverDraft(p, true)}
                >
                  Recuperar formulario
                </Button>
                <Button
                  variant="ghost"
                  disabled={busy || checking}
                  onClick={() =>
                    persist({
                      ...ledger.current,
                      drafts: ledger.current.drafts.filter(
                        (x) => x.id !== p.id,
                      ),
                    })
                  }
                >
                  Descartar borrador
                </Button>
              </div>
            </div>
          ))}
        </details>
      )}
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-red-200 p-4 text-red-700"
        >
          {parseApiError(error)}{" "}
          <Button variant="outline" onClick={() => refresh()}>
            Reintentar
          </Button>
        </p>
      )}
      {(events.isLoading || (eventId && detail.isLoading)) && (
        <p role="status">Cargando eventos…</p>
      )}
      {!eventId && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {events.data?.map((ev) => (
            <button
              key={ev.id}
              onClick={() => {
                setEventId(ev.id);
                setCancelledOpen(false);
                setExpandedBookingId("");
              }}
              className="rounded-2xl border bg-card p-5 text-left shadow-sm transition hover:border-blue-400 hover:shadow-md"
            >
              <div className="flex items-start justify-between gap-3">
                <h3 className="font-semibold text-lg">{ev.name}</h3>
                <CalendarDays className="h-5 w-5 text-blue-600" />
              </div>
              <p className="mt-2 text-sm text-muted-foreground">
                {day(ev.date)} · {ev.time} · {ev.areaName}
              </p>
              <p className="my-4 text-sm">{ev.includes}</p>
              <div className="flex flex-wrap gap-2 text-sm">
                <span className="rounded-full bg-blue-50 px-3 py-1 text-blue-800 dark:bg-blue-950 dark:text-blue-100">
                  {ev.persons}/{ev.capacity} personas
                </span>
                <span className="rounded-full bg-muted px-3 py-1">
                  {ev.bookingCount} reservas
                </span>
              </div>
              <p className="mt-4 text-sm">
                Adulto {peso(ev.adult_price)} · Niño {peso(ev.child_price)}
              </p>
            </button>
          ))}
          {events.data?.length === 0 && (
            <p className="rounded-2xl border border-dashed p-8 text-muted-foreground">
              Creá el primer evento y empezá a tomar reservas, con o sin mesa
              asignada.
            </p>
          )}
        </div>
      )}
      {eventId && e && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              [Users, "Comensales", `${e.persons} / ${e.capacity}`],
              [UtensilsCrossed, "Reservas", String(e.bookingCount)],
              [
                Wallet,
                "Anticipos registrados",
                peso(bookings.reduce((sum, b) => sum + Number(b.advances), 0)),
              ],
            ].map(([Icon, label, value]) => {
              const I = Icon as typeof Users;
              return (
                <div
                  key={String(label)}
                  className="flex items-center gap-3 rounded-2xl border bg-card p-4"
                >
                  <I className="h-5 w-5 text-blue-600" />
                  <div>
                    <p className="text-sm text-muted-foreground">
                      {String(label)}
                    </p>
                    <p className="text-xl font-semibold">{String(value)}</p>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="rounded-2xl border bg-muted/30 p-4">
            <p className="font-medium">Qué incluye</p>
            <p className="mt-1 whitespace-pre-line text-sm text-muted-foreground">
              {e.includes}
            </p>
            <p className="mt-2 text-sm">
              Adulto {peso(e.adult_price)} · Niño {peso(e.child_price)}
            </p>
          </div>
          <div
            className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3"
            key={eventId}
          >
            {activeBookings.map((b) => (
              <BookingCard
                key={b.reservation_id}
                booking={b}
                open={expandedBookingId === b.reservation_id}
                onToggle={() =>
                  setExpandedBookingId((current) =>
                    current === b.reservation_id ? "" : b.reservation_id,
                  )
                }
              >
                <p className="text-sm text-muted-foreground">
                  {b.phone && <span>{b.phone} · </span>}
                  {b.adults} adultos · {b.children} niños
                </p>
                <p className="my-3 text-sm font-medium text-blue-700 dark:text-blue-300">
                  {b.tables.length
                    ? "Mesas " + b.tables.map((t: Row) => t.number).join(" + ")
                    : "Sin mesa asignada"}
                </p>
                {b.notes && (
                  <p className="mb-3 rounded-xl bg-muted/50 p-3 text-sm whitespace-pre-line">
                    {b.notes}
                  </p>
                )}
                <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3 rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-900">
                  <div>
                    <dt className="text-muted-foreground">Contratado</dt>
                    <dd className="font-semibold">
                      {peso(b.contracted_total)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Anticipos</dt>
                    <dd className="font-semibold">{peso(b.advances)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">
                      {b.orderStatus === "closed"
                        ? "Cobrado al cierre"
                        : b.orderId
                          ? "Saldo actual"
                          : "Saldo del menú"}
                    </dt>
                    <dd className="font-semibold">
                      {peso(
                        b.orderStatus === "closed"
                          ? b.orderTotal
                          : Number(b.orderTotal ?? b.contracted_total) -
                              Number(b.advances),
                      )}
                    </dd>
                  </div>
                </dl>
                <BookingPayments
                  booking={b}
                  busy={busy}
                  onRetry={(id) => retryDocument.mutate(id)}
                />
                {b.status === "confirmed" &&
                  b.tables.length > 0 &&
                  b.tables.reduce(
                    (sum: number, t: Row) => sum + Number(t.capacity || 0),
                    0,
                  ) <
                    b.adults + b.children && (
                    <p
                      role="status"
                      className="mt-3 text-sm text-amber-700 dark:text-amber-300"
                    >
                      Revisá las mesas: su capacidad no alcanza para los
                      comensales actuales.
                    </p>
                  )}
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => open("booking", b)}
                  >
                    {b.status === "confirmed"
                      ? "Editar reserva"
                      : "Corregir datos"}
                  </Button>
                  {b.status === "confirmed" && (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => open("tables", b)}
                        disabled={busy}
                      >
                        Asignar mesas
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => open("advance", b)}
                        disabled={
                          busy ||
                          Number(b.advances) >= Number(b.contracted_total)
                        }
                      >
                        Agregar anticipo
                      </Button>
                      <Button
                        size="sm"
                        disabled={
                          busy ||
                          !b.tables.length ||
                          getArgentinaToday() < e.date ||
                          getArgentinaToday() > e.endDate
                        }
                        onClick={() =>
                          mutation.mutate({
                            method: "POST",
                            path: "/bookings/" + b.reservation_id + "/start",
                            data: {},
                          })
                        }
                      >
                        Iniciar servicio
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => open("cancel", b)}
                        disabled={busy}
                      >
                        Cancelar reserva
                      </Button>
                    </>
                  )}
                  {b.orderId && b.orderStatus !== "closed" && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={async () => {
                        try {
                          await onOpenOrder(b.orderId);
                        } catch (error) {
                          toast({
                            title: "No se pudo abrir la cuenta",
                            description: parseApiError(error),
                            variant: "destructive",
                          });
                        }
                      }}
                    >
                      Abrir cuenta
                    </Button>
                  )}
                  {b.orderStatus === "closed" && (
                    <Button variant="outline" size="sm" asChild>
                      <a
                        href={
                          "/api/restaurant/orders/" + b.orderId + "/receipt-pdf"
                        }
                        target="_blank"
                        rel="noreferrer"
                      >
                        Ver comprobante
                      </a>
                    </Button>
                  )}
                  {b.finalDocumentStatus === "pending" && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => retryFinalDocument.mutate(b.orderId)}
                    >
                      Completar comprobante del cierre
                    </Button>
                  )}
                  {b.finalInvoiceId && (
                    <Button variant="outline" size="sm" asChild>
                      <a
                        href={
                          "/api/billing/invoices/" + b.finalInvoiceId + "/pdf"
                        }
                        target="_blank"
                        rel="noreferrer"
                      >
                        Ver factura
                      </a>
                    </Button>
                  )}
                </div>
              </BookingCard>
            ))}
            {!activeBookings.length && (
              <p className="rounded-2xl border border-dashed p-7 text-muted-foreground">
                Este evento no tiene reservas activas. Podés tomarlas sin
                asignar mesas.
              </p>
            )}
          </div>
          {cancelledBookings.length > 0 && (
            <section className="border-t pt-4" aria-label="Reservas canceladas">
              <button
                type="button"
                aria-expanded={cancelledOpen}
                aria-controls={cancelledListId}
                onClick={() => setCancelledOpen(!cancelledOpen)}
                className="flex items-center gap-2 text-sm font-semibold text-muted-foreground"
              >
                <ChevronDown
                  className={`h-4 w-4 transition-transform ${cancelledOpen ? "rotate-180" : ""}`}
                />
                Reservas canceladas ({cancelledBookings.length})
              </button>
              {cancelledOpen && (
                <ul id={cancelledListId} className="mt-3 divide-y">
                  {cancelledBookings.map((b) => (
                    <li key={b.reservation_id} className="py-4 text-sm">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className="font-medium">{b.guestName}</h3>
                        <span className="text-xs text-muted-foreground">
                          Cancelada
                        </span>
                      </div>
                      <p className="mt-1 text-muted-foreground">
                        {b.phone} · {b.adults} adultos · {b.children} niños
                      </p>
                      <p className="mt-2">
                        Contratado: {peso(b.contracted_total)} · Anticipos
                        conservados: {peso(b.advances)}
                      </p>
                      {b.notes && (
                        <p className="mt-2 whitespace-pre-line text-muted-foreground">
                          {b.notes}
                        </p>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="mt-2"
                        disabled={busy}
                        onClick={() => open("booking", b)}
                      >
                        Corregir datos
                      </Button>
                      <BookingPayments
                        booking={b}
                        busy={busy}
                        onRetry={(id) => retryDocument.mutate(id)}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
      <Dialog
        open={!!mode}
        onOpenChange={(value) => {
          if (!value && !busy) {
            formNavigation.current++;
            restoredDraft.current = null;
            setMode(null);
          }
        }}
      >
        <DialogContent className="flex max-h-[90dvh] max-w-2xl flex-col overflow-hidden rounded-3xl p-0 sm:rounded-3xl">
          <DialogHeader className="border-b bg-slate-50 px-6 py-5 dark:bg-slate-900">
            <DialogTitle>
              {
                {
                  event: selected?.event_id
                    ? "Editar evento restaurant"
                    : "Crear evento restaurant",
                  booking: selected?.reservation_id
                    ? "Editar reserva"
                    : "Nueva reserva",
                  advance: "Registrar anticipo",
                  tables: "Asignar mesas",
                  cancel: "Cancelar reserva",
                }[mode || "event"]
              }
            </DialogTitle>
            <DialogDescription>
              {selected
                ? selected.guestName
                : e?.name || "Menú, fecha y lugares disponibles."}
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
            {mode === "event" && (
              <>
                <Field label="Nombre del evento">
                  <Input
                    value={event.name}
                    onChange={(x) =>
                      setEvent({ ...event, name: x.target.value })
                    }
                    placeholder="Cena de Navidad"
                  />
                </Field>
                <Field label="Qué incluye">
                  <Textarea
                    value={event.description}
                    onChange={(x) =>
                      setEvent({ ...event, description: x.target.value })
                    }
                  />
                </Field>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <Field label="Fecha">
                    <Input
                      type="date"
                      value={event.date}
                      onChange={(x) =>
                        setEvent({ ...event, date: x.target.value })
                      }
                    />
                  </Field>
                  <Field label="Desde">
                    <Input
                      type="time"
                      value={event.time}
                      onChange={(x) =>
                        setEvent({ ...event, time: x.target.value })
                      }
                    />
                  </Field>
                  <Field label="Hasta">
                    <Input
                      type="time"
                      value={event.endTime}
                      onChange={(x) =>
                        setEvent({ ...event, endTime: x.target.value })
                      }
                    />
                  </Field>
                </div>
                {event.endTime < event.time && (
                  <p className="text-xs text-muted-foreground">
                    El evento termina al día siguiente.
                  </p>
                )}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Salón">
                    <select
                      className={selectClass}
                      value={event.areaId}
                      onChange={(x) => {
                        const a = catalog.data?.areas.find(
                          (a) => a.id === x.target.value,
                        );
                        setEvent({
                          ...event,
                          areaId: x.target.value,
                          capacity: String(a?.capacity || ""),
                        });
                      }}
                    >
                      <option value="">Elegir salón</option>
                      {catalog.data?.areas
                        .filter((a) => a.isActive === "true")
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name} · {a.capacity} personas
                          </option>
                        ))}
                    </select>
                  </Field>
                  <Field label="Cupo de personas">
                    <Input
                      type="number"
                      min="1"
                      max="2000"
                      step="1"
                      value={event.capacity}
                      onChange={(x) =>
                        setEvent({ ...event, capacity: x.target.value })
                      }
                    />
                  </Field>
                </div>
                <p className="text-xs text-muted-foreground">
                  El cupo se ajusta para este evento según su armado. La
                  capacidad del salón es una referencia inicial.
                </p>
                {capacityBelowBookings && (
                  <p role="alert" className="text-sm text-destructive">
                    Ya hay {e?.persons} comensales confirmados. El cupo no puede
                    quedar por debajo de esa cantidad.
                  </p>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Precio por adulto">
                    <Input
                      inputMode="decimal"
                      value={event.adultPrice}
                      onChange={(x) =>
                        setEvent({ ...event, adultPrice: x.target.value })
                      }
                    />
                  </Field>
                  <Field label="Precio por niño">
                    <Input
                      inputMode="decimal"
                      value={event.childPrice}
                      onChange={(x) =>
                        setEvent({ ...event, childPrice: x.target.value })
                      }
                    />
                  </Field>
                </div>
                <div className="rounded-2xl border bg-muted/20 p-4 space-y-3">
                  <h4 className="font-medium">
                    Productos incluidos en el menú
                  </h4>
                  <p className="text-xs text-muted-foreground">
                    Se cargan al iniciar el servicio, para enviarlos a cocina y
                    registrar su consumo de stock. Las cantidades son por
                    persona.
                  </p>
                  <Field label="Producto">
                    <RestaurantEventProductSelect
                      items={items}
                      value={product}
                      onChange={setProduct}
                    />
                  </Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Para">
                      <select
                        className={selectClass}
                        value={audience}
                        onChange={(x) => setAudience(x.target.value)}
                      >
                        <option value="all">Todos</option>
                        <option value="adult">Adultos</option>
                        <option value="child">Niños</option>
                      </select>
                    </Field>
                    <Field label="Cantidad por persona">
                      <Input
                        type="number"
                        min="1"
                        max="20"
                        value={quantity}
                        onChange={(x) => setQuantity(x.target.value)}
                      />
                    </Field>
                  </div>
                  <Button
                    variant="outline"
                    disabled={!product || !Number(quantity)}
                    onClick={() => {
                      setEvent({
                        ...event,
                        menu: [
                          ...event.menu,
                          {
                            menuItemId: product,
                            audience,
                            quantity: Number(quantity),
                          },
                        ],
                      });
                      setProduct("");
                    }}
                  >
                    Agregar al menú
                  </Button>
                  <ul className="space-y-2">
                    {event.menu.map((line, index) => (
                      <li
                        key={index}
                        className="flex items-center justify-between gap-2 rounded-xl bg-background p-2 text-sm"
                      >
                        <span>
                          {items.find((i) => i.id === line.menuItemId)?.name} ·{" "}
                          {line.quantity} por{" "}
                          {line.audience === "all"
                            ? "persona"
                            : line.audience === "adult"
                              ? "adulto"
                              : "niño"}
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setEvent({
                              ...event,
                              menu: event.menu.filter((_, n) => n !== index),
                            })
                          }
                        >
                          Quitar
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              </>
            )}
            {mode === "booking" && (
              <>
                <Field label="Titular">
                  <Input
                    value={guest.guestName}
                    onChange={(x) =>
                      setGuest({ ...guest, guestName: x.target.value })
                    }
                  />
                </Field>
                <Field label="Teléfono">
                  <Input
                    value={guest.guestPhone}
                    onChange={(x) =>
                      setGuest({ ...guest, guestPhone: x.target.value })
                    }
                  />
                </Field>
                <Field label="Email">
                  <Input
                    type="email"
                    value={guest.guestEmail}
                    onChange={(x) =>
                      setGuest({ ...guest, guestEmail: x.target.value })
                    }
                  />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Adultos">
                    <Input
                      type="number"
                      min="0"
                      disabled={!canEditGuestCount}
                      value={guest.adults}
                      onChange={(x) =>
                        setGuest({ ...guest, adults: x.target.value })
                      }
                    />
                  </Field>
                  <Field label="Niños">
                    <Input
                      type="number"
                      min="0"
                      disabled={!canEditGuestCount}
                      value={guest.children}
                      onChange={(x) =>
                        setGuest({ ...guest, children: x.target.value })
                      }
                    />
                  </Field>
                </div>
                <Field label="Observaciones / necesidades alimentarias">
                  <Textarea
                    value={guest.notes}
                    onChange={(x) =>
                      setGuest({ ...guest, notes: x.target.value })
                    }
                  />
                </Field>
                <p className="rounded-xl bg-blue-50 p-4 font-semibold text-blue-950 dark:bg-blue-950 dark:text-blue-100">
                  Total contratado: {peso(bookingTotal)}
                </p>
                {selected ? (
                  <div className="space-y-2 text-sm">
                    <p className="text-muted-foreground">
                      Se conservan las tarifas y el menú acordados, los
                      anticipos y los comprobantes anteriores.
                    </p>
                    {!canEditGuestCount && (
                      <p role="status" className="text-muted-foreground">
                        En esta reserva solo se corrigen datos de contacto y
                        observaciones. La reserva conserva su estado; las
                        comandas y comprobantes mantienen sus datos originales.
                      </p>
                    )}
                    {canEditGuestCount &&
                      assignedCapacity > 0 &&
                      Number(guest.adults) + Number(guest.children) >
                        assignedCapacity && (
                        <p
                          role="status"
                          className="text-amber-700 dark:text-amber-300"
                        >
                          Las mesas asignadas tienen lugar para{" "}
                          {assignedCapacity} personas. Revisá su asignación
                          antes de iniciar el servicio.
                        </p>
                      )}
                    {bookingCredit > 0 && (
                      <p
                        role="status"
                        className="rounded-xl border border-amber-300 p-3 text-amber-800 dark:text-amber-200"
                      >
                        Los anticipos superan el nuevo total en{" "}
                        {peso(bookingCredit)}. Ese saldo a favor se conserva
                        para su revisión; este cambio no genera una devolución.
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Se guarda sin mesa asignada. Después podés elegir una o
                    varias mesas.
                  </p>
                )}
              </>
            )}
            {mode === "advance" && (
              <>
                <p>
                  Saldo pendiente:{" "}
                  <strong>
                    {peso(
                      Number(selected?.contracted_total) -
                        Number(selected?.advances),
                    )}
                  </strong>
                </p>
                <Field label="Importe del anticipo">
                  <Input
                    inputMode="decimal"
                    value={advance.amount}
                    onChange={(x) =>
                      setAdvance({ ...advance, amount: x.target.value })
                    }
                  />
                </Field>
                <Field label="Medio de pago">
                  <select
                    className={selectClass}
                    value={advance.method}
                    onChange={(x) =>
                      setAdvance({
                        ...advance,
                        method: x.target.value,
                        receiptType:
                          x.target.value === "efectivo"
                            ? advance.receiptType
                            : "FB",
                      })
                    }
                  >
                    {Object.entries({
                      efectivo: "Efectivo",
                      transferencia: "Transferencia",
                      tarjeta_debito: "Tarjeta de débito",
                      tarjeta_credito: "Tarjeta de crédito",
                      mercadopago: "Mercado Pago",
                    }).map(([key, name]) => (
                      <option value={key} key={key}>
                        {name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Comprobante">
                  <select
                    className={selectClass}
                    value={advance.receiptType}
                    onChange={(x) =>
                      setAdvance({ ...advance, receiptType: x.target.value })
                    }
                  >
                    {advance.method === "efectivo" && (
                      <option value="ticket">Ticket</option>
                    )}
                    <option value="FB">Factura B</option>
                  </select>
                </Field>
                {advance.receiptType === "FB" && (
                  <Field label="DNI del titular (Factura B)">
                    <Input
                      inputMode="numeric"
                      value={advance.dni}
                      onChange={(x) =>
                        setAdvance({ ...advance, dni: x.target.value })
                      }
                    />
                  </Field>
                )}
                <Field label="Referencia / observaciones">
                  <Input
                    value={advance.notes}
                    onChange={(x) =>
                      setAdvance({ ...advance, notes: x.target.value })
                    }
                  />
                </Field>
                <p className="rounded-xl bg-blue-50 p-3 text-sm text-blue-950 dark:bg-blue-950 dark:text-blue-100">
                  Se registra en el turno actual de Restaurant. El día del
                  evento se descuenta del total y se cobra el saldo restante.
                </p>
              </>
            )}
            {mode === "tables" && (
              <>
                <p className="text-sm text-muted-foreground">
                  Elegí una o varias mesas. Podés guardar sin seleccionar
                  ninguna y asignarlas después.
                </p>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {detail.data?.tables.map((t) => {
                    const other = bookings.find(
                      (b) =>
                        b.reservation_id !== selected?.reservation_id &&
                        !["cancelled", "completed"].includes(b.status) &&
                        b.tables.some((x: Row) => x.id === t.id),
                    );
                    const checked = tableIds.includes(t.id);
                    return (
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        disabled={!!other}
                        onClick={() =>
                          setTableIds((current) =>
                            current.includes(t.id)
                              ? current.filter((id) => id !== t.id)
                              : [...current, t.id],
                          )
                        }
                        key={t.id}
                        className={`flex cursor-pointer items-center gap-3 rounded-2xl border p-4 ${checked ? "border-blue-500 bg-blue-50 dark:bg-blue-950" : ""} ${other ? "opacity-50" : ""}`}
                      >
                        <CheckCircle2
                          className={
                            checked
                              ? "h-5 w-5 text-blue-600"
                              : "h-5 w-5 text-muted-foreground"
                          }
                        />
                        <span>
                          <strong>Mesa {t.number}</strong>
                          <span className="block text-xs text-muted-foreground">
                            {t.capacity} lugares{other ? " · Asignada" : ""}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
                <p className="font-medium">
                  {tableIds.length} mesas ·{" "}
                  {detail.data?.tables
                    .filter((t) => tableIds.includes(t.id))
                    .reduce((sum, t) => sum + t.capacity, 0)}{" "}
                  lugares ·{" "}
                  {Number(selected?.adults) + Number(selected?.children)}{" "}
                  comensales
                </p>
              </>
            )}
            {mode === "cancel" && (
              <>
                <p className="text-sm">
                  Los anticipos quedan conservados para su revisión por
                  Administración.
                </p>
                <Field label="Motivo">
                  <Textarea
                    value={reason}
                    onChange={(x) => setReason(x.target.value)}
                  />
                </Field>
              </>
            )}
          </div>
          <DialogFooter className="border-t px-6 py-4">
            <Button
              variant="outline"
              onClick={() => {
                formNavigation.current++;
                restoredDraft.current = null;
                setMode(null);
              }}
              disabled={busy}
            >
              Volver
            </Button>
            <Button
              onClick={submit}
              disabled={
                busy ||
                capacityBelowBookings ||
                (mode === "cancel" && reason.trim().length < 5)
              }
            >
              {busy
                ? "Guardando…"
                : mode === "advance"
                  ? "Registrar anticipo"
                  : mode === "booking"
                    ? selected
                      ? "Guardar cambios"
                      : "Crear reserva"
                    : mode === "event"
                      ? selected?.event_id
                        ? "Guardar evento"
                        : "Crear evento"
                      : mode === "cancel"
                        ? "Cancelar reserva"
                        : "Guardar mesas"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  const generated = useId(),
    child = children as React.ReactElement<{ id?: string }>;
  const id =
    isValidElement(child) && child.props.id ? child.props.id : generated;
  return (
    <div className="space-y-2 text-sm font-medium">
      <Label htmlFor={id}>{label}</Label>
      {isValidElement(child) ? cloneElement(child, { id }) : children}
    </div>
  );
}

/** Presentation only: retain the service's gross total after the order closes net of advances. */
function BookingCard({
  booking: b,
  open,
  onToggle,
  children,
}: {
  booking: Row;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const detailId = useId();
  const titleId = useId();
  const closed = b.orderStatus === "closed";
  const advances = Number(b.advances || 0);
  const total = closed
    ? Number(
        b.serviceTotal ??
          Number(b.orderTotal || 0) + Number(b.advanceApplied ?? advances),
      )
    : Number(b.orderTotal ?? b.contracted_total);
  const paid = advances + (closed ? Number(b.orderTotal || 0) : 0);
  const balance = Math.round((total - paid) * 100) / 100;
  const pendingDocument =
    b.finalDocumentStatus === "pending" ||
    b.payments.some((p: Row) => p.documentStatus === "pending");
  const status =
    (
      {
        confirmed: "Confirmada",
        check_in: "En servicio",
        completed: "Cerrada",
      } as Record<string, string>
    )[b.status] || b.status;
  return (
    <article
      aria-labelledby={titleId}
      className={`min-w-0 rounded-2xl border bg-card shadow-sm transition-colors ${open ? "sm:col-span-2 xl:col-span-3 border-blue-300 dark:border-blue-800" : "hover:border-blue-200 dark:hover:border-blue-800"}`}
    >
      <div className="p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3
              id={titleId}
              className={`text-sm font-semibold ${open ? "break-words" : "truncate"}`}
              title={b.guestName}
            >
              {b.guestName}
            </h3>
            <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
              <Users className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {Number(b.adults) + Number(b.children)} comensales
            </p>
          </div>
          <span className="shrink-0 rounded-full bg-muted px-2 py-1 text-[11px]">
            {status}
          </span>
        </div>
        <dl
          aria-label="Resumen de la reserva"
          className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-muted/40 px-3 py-2 text-xs"
        >
          <div className="min-w-0">
            <dt className="text-muted-foreground">Total</dt>
            <dd className="mt-1 break-words font-semibold tabular-nums">
              {peso(total)}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-muted-foreground">Pagado</dt>
            <dd className="mt-1 break-words font-semibold tabular-nums">
              {peso(paid)}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-muted-foreground">
              {balance < 0 ? "A favor" : "Saldo"}
            </dt>
            <dd
              className={`mt-1 break-words font-semibold tabular-nums ${balance > 0 ? "text-amber-700 dark:text-amber-300" : "text-emerald-700 dark:text-emerald-300"}`}
            >
              {peso(Math.abs(balance))}
            </dd>
          </div>
        </dl>
        {pendingDocument && (
          <p className="mt-2 text-xs font-medium text-amber-700 dark:text-amber-300">
            Comprobante pendiente
          </p>
        )}
        <button
          type="button"
          aria-label={`${open ? "Ocultar" : "Ver"} detalle de ${b.guestName}`}
          aria-expanded={open}
          aria-controls={detailId}
          onClick={onToggle}
          className="mt-2 flex min-h-8 w-full items-center justify-between gap-2 rounded-lg px-1 text-xs font-medium text-blue-700 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 dark:text-blue-300 dark:hover:bg-blue-950"
        >
          {open ? "Ocultar detalle" : "Ver detalle y acciones"}
          <ChevronDown
            className={`h-4 w-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
            aria-hidden="true"
          />
        </button>
      </div>
      <div id={detailId} hidden={!open} className="border-t p-4">
        {children}
      </div>
    </article>
  );
}

function BookingPayments({
  booking: b,
  busy,
  onRetry,
}: {
  booking: Row;
  busy: boolean;
  onRetry: (id: string) => void;
}) {
  if (!b.payments.length) return null;
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer text-blue-700 dark:text-blue-300">
        Ver {b.payments.length} anticipos y comprobantes
      </summary>
      <ul className="mt-2 space-y-2">
        {b.payments.map((p: Row) => (
          <li key={p.id} className="rounded-xl bg-muted/40 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {day(p.date)} · {p.method} · {peso(p.amount)}
              </span>
              {p.documentStatus === "pending" ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => onRetry(p.id)}
                >
                  Completar comprobante
                </Button>
              ) : p.invoiceId ? (
                <a
                  className="text-blue-700 underline dark:text-blue-300"
                  target="_blank"
                  rel="noreferrer"
                  href={"/api/billing/invoices/" + p.invoiceId + "/pdf"}
                >
                  Comprobante
                </a>
              ) : (
                <span>Revisar registro previo</span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">{p.receipt}</p>
          </li>
        ))}
      </ul>
    </details>
  );
}
