import {
  Pin,
  Plus,
  Pencil,
  CalendarDays,
  CalendarClock,
  Archive,
  Search,
  RefreshCw,
  MessageSquare,
  ListTodo,
  Check,
  CheckCircle2,
  Clock3,
  Users,
  DoorOpen,
  Utensils,
  Sparkles,
  Wrench,
  Megaphone,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/App";
import {
  NEWS,
  NEWS_AREAS,
  areaPermission,
  newsBucket,
  type NewsArea,
  type NewsItem,
  type NewsConfig,
} from "@shared/internalNews";
import { formatDisplayDate, formatDisplayDateTime } from "@shared/date-display";
import { getArgentinaToday } from "@/lib/date-utils";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { LegacyHandoverHistory } from "./reception-handover";
import { HANDOVER_PERMISSION } from "@shared/receptionHandover";
const input =
  "w-full min-w-0 max-w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 shadow-sm outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 disabled:opacity-60 dark:[color-scheme:dark] dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100";
const box =
  "min-w-0 space-y-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-slate-800 dark:bg-slate-950";
const base = "/api/internal-news";
async function request<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const r = await fetch(base + path, {
    method,
    credentials: "include",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!r.ok) {
    const payload = await r.json().catch(() => ({}));
    throw Object.assign(
      new Error(payload.message || "No se pudo completar la operación"),
      { status: r.status },
    );
  }
  return r.json();
}
function useRead<T>(path: string, enabled = true) {
  const { user, hasPermission } = useAuth();
  const scope = Object.keys(NEWS_AREAS).filter(a => hasPermission(areaPermission(a as NewsArea))).join(",");
  return useQuery<T>({
    queryKey: ["internal-news", user?.id, user?.role, scope, path],
    queryFn: () => request<T>(path),
    enabled: !!user && enabled && hasPermission(NEWS.view),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: 60000,
  });
}
function useWrite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      path,
      method,
      body,
    }: {
      path: string;
      method: string;
      body: unknown;
    }) => request<{ id: string }>(path, method, body),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["internal-news"] });
      for (const key of [
        "reception-handover",
        "/api/hospitality/dashboard",
        "/api/hospitality/alerts",
        "/api/hospitality/stay-notes/active",
        "/api/notifications",
      ])
        void qc.invalidateQueries({ queryKey: [key] });
    },
  });
}
const ErrorMessage = ({ error }: { error: unknown }) =>
  error ? (
    <p role="alert" className="rounded border border-destructive p-3 text-sm">
      {error instanceof Error
        ? error.message
        : "No se pudo consultar. Reintentá."}
    </p>
  ) : null;
const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="grid min-w-0 gap-1 text-sm">
    {label}
    {children}
  </label>
);
const areaName = (a: string) =>
  NEWS_AREAS[a as NewsArea] ?? (a === "all" ? "Todas las áreas" : a);
const areaStyle: Record<
  string,
  {
    icon: typeof Users;
    accent: string;
    tile: string;
    line: string;
    placeholder: string;
  }
> = {
  reception: {
    icon: DoorOpen,
    accent: "text-blue-700 dark:text-blue-300",
    tile: "bg-blue-50 dark:bg-blue-950/60",
    line: "bg-blue-500",
    placeholder:
      "Llegadas especiales, paquetes a destacar o indicaciones para Recepción.",
  },
  restaurant: {
    icon: Utensils,
    accent: "text-orange-700 dark:text-orange-300",
    tile: "bg-orange-50 dark:bg-orange-950/60",
    line: "bg-orange-500",
    placeholder:
      "Especiales del día, platos no disponibles o recomendaciones para el servicio.",
  },
  spa: {
    icon: Sparkles,
    accent: "text-teal-700 dark:text-teal-300",
    tile: "bg-teal-50 dark:bg-teal-950/60",
    line: "bg-teal-500",
    placeholder:
      "Tratamientos a destacar, recomendaciones o cambios para el equipo de SPA.",
  },
  maintenance: {
    icon: Wrench,
    accent: "text-slate-700 dark:text-slate-300",
    tile: "bg-slate-100 dark:bg-slate-800",
    line: "bg-slate-500",
    placeholder: "Indicaciones y prioridades para el equipo de Mantenimiento.",
  },
  events: {
    icon: CalendarDays,
    accent: "text-violet-700 dark:text-violet-300",
    tile: "bg-violet-50 dark:bg-violet-950/60",
    line: "bg-violet-500",
    placeholder: "Indicaciones importantes para los eventos y el equipo.",
  },
  commercial: {
    icon: Megaphone,
    accent: "text-indigo-700 dark:text-indigo-300",
    tile: "bg-indigo-50 dark:bg-indigo-950/60",
    line: "bg-indigo-500",
    placeholder:
      "Paquetes, propuestas o indicaciones para el equipo Comercial.",
  },
};
const defaultAreaStyle = {
  icon: Users,
  accent: "text-blue-700 dark:text-blue-300",
  tile: "bg-blue-50 dark:bg-blue-950/60",
  line: "bg-blue-500",
  placeholder:
    "Indicaciones, cambios o información que tu equipo necesita tener a mano.",
};
const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
type PendingNews = { requestId: string; body: any };
function NewsForm({
  config,
  item,
  onSaved,
  onCancel,
  onPause,
  retry,
}: {
  config: NewsConfig;
  item?: NewsItem;
  onSaved: () => void;
  onCancel: () => void;
  onPause: (attempt: PendingNews) => void;
  retry: PendingNews | null;
}) {
  const [text, setText] = useState<string>(
      retry?.body.text ?? item?.text ?? "",
    ),
    [type, setType] = useState<"notice" | "task">(
      retry?.body.type ?? (item?.type === "task" ? "task" : "notice"),
    ),
    [areas, setAreas] = useState<string[]>(
      retry?.body.areas ?? item?.areas ?? config.areas.slice(0, 1),
    ),
    [startsOn, setStart] = useState(
      retry?.body.startsOn ?? item?.startsOn ?? config.today,
    ),
    [endsOn, setEnd] = useState(
      retry?.body.endsOn ?? item?.endsOn ?? config.today,
    ),
    [reservationId, setReservation] = useState(
      retry?.body.reservationId ?? item?.reservationId ?? "",
    ),
    [roomId, setRoom] = useState(retry?.body.roomId ?? item?.roomId ?? ""),
    [dateMode, setMode] = useState(
      retry?.body.dateMode ?? item?.dateMode ?? "fixed",
    ),
    [lookup, setLookup] = useState(""),
    [fingerprint, setFingerprint] = useState(item?.fingerprint),
    [uncertain, setUncertain] = useState(!!retry),
    [referenceError, setReferenceError] = useState<unknown>(null);
  const rooms = useRead<{ id: string; roomNumber: string }[]>("/rooms"),
    reservations = useRead<
      {
        id: string;
        code: string;
        name: string;
        room: string;
        arrival: string;
      }[]
    >(
      "/reservations?q=" + encodeURIComponent(lookup),
      config.canLinkReservation && lookup.trim().length >= 2,
    ),
    write = useWrite(),
    attempt = useRef<PendingNews | null>(retry);
  const locked = write.isPending || uncertain;
  return (
    <form
      className="space-y-5"
      onSubmit={async (e) => {
        e.preventDefault();
        if (write.isPending) return;
        const body = {
          text,
          type,
          areas,
          startsOn,
          endsOn,
          dateMode,
          reservationId: reservationId || null,
          roomId: roomId || null,
        };
        if (!item && !attempt.current) {
          const requestId = crypto.randomUUID();
          attempt.current = { requestId, body: { ...body, requestId } };
        }
        try {
          await write.mutateAsync({
            method: item ? "PUT" : "POST",
            path: item ? "/items/" + encodeURIComponent(item.id) : "/items",
            body: item
              ? { ...body, expectedFingerprint: fingerprint }
              : attempt.current!.body,
          });
          onSaved();
        } catch (error: any) {
          if (!item) {
            // A timeout can mean the operation committed. Consult its request ID;
            // never generate another request automatically after an uncertain save.
            try {
              const saved = await request<{ id: string | null }>(
                "/requests/" + attempt.current!.requestId,
              );
              if (saved.id) {
                onSaved();
                return;
              }
              if (typeof error?.status === "number") {
                setUncertain(false);
                attempt.current = null;
              } else setUncertain(true);
            } catch {
              setUncertain(true);
            }
          }
        }
      }}
    >
      <fieldset disabled={locked} className="space-y-5 min-w-0">
        <Field label="Qué hay que comunicar">
          <textarea
            autoFocus
            className={input + " min-h-32 resize-y text-base leading-relaxed"}
            value={text}
            maxLength={2000}
            required
            placeholder="Escribí lo que tu equipo necesita saber…"
            onChange={(e) => setText(e.target.value)}
          />
        </Field>
        <label
          className={
            "flex items-center gap-3 rounded-xl border p-3 text-sm transition-colors " +
            (type === "task"
              ? "border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30"
              : "border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900")
          }
        >
          <input
            type="checkbox"
            className="h-4 w-4 shrink-0 accent-blue-600"
            checked={type === "task"}
            onChange={(e) => setType(e.target.checked ? "task" : "notice")}
          />
          Hay algo por hacer (permite marcar Hecho)
        </label>
        <fieldset className="space-y-2">
          <legend className="text-sm mb-2">Para qué áreas</legend>
          <div className="flex flex-wrap gap-2">
            {Object.entries(NEWS_AREAS).map(([a, label]) => (
              <label
                key={a}
                className={
                  "flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors " +
                  (areas.includes(a)
                    ? "border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-200"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300")
                }
              >
                <input
                  type="checkbox"
                  className="h-3.5 w-3.5 accent-blue-600"
                  checked={areas.includes(a)}
                  onChange={(e) =>
                    setAreas(
                      e.target.checked
                        ? [...areas, a]
                        : areas.filter((x) => x !== a),
                    )
                  }
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Desde">
            <input
              type="date"
              className={input}
              value={startsOn}
              required
              disabled={dateMode === "arrival"}
              onChange={(e) => {
                setStart(e.target.value);
                if (endsOn < e.target.value) setEnd(e.target.value);
              }}
            />
          </Field>
          <Field label="Hasta">
            <input
              type="date"
              className={input}
              value={endsOn}
              min={startsOn}
              required
              disabled={dateMode === "arrival"}
              onChange={(e) => setEnd(e.target.value)}
            />
          </Field>
        </div>
        <details
          open={!!item?.reservationId || !!item?.roomId}
          className="rounded-xl border border-slate-200 p-3.5 open:space-y-3 dark:border-slate-800"
        >
          <summary className="cursor-pointer text-sm font-medium">
            Relacionar con reserva o habitación (opcional)
          </summary>
          {config.canLinkReservation && (
            <div className="space-y-2">
              <Field label="Buscar reserva">
                <input
                  className={input}
                  value={lookup}
                  placeholder="Apellido, código o habitación"
                  onChange={(e) => setLookup(e.target.value)}
                />
              </Field>
              <ErrorMessage error={reservations.error} />
              {lookup.trim().length >= 2 && (
                <Field label="Resultados de reservas">
                  <select
                    className={input}
                    value={reservationId}
                    onChange={(e) => setReservation(e.target.value)}
                  >
                    <option value="">Sin reserva</option>
                    {reservationId &&
                      !reservations.data?.some(
                        (r) => r.id === reservationId,
                      ) && (
                        <option value={reservationId}>
                          {item?.reservationCode ?? reservationId}
                        </option>
                      )}
                    {reservations.data?.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} · {r.code} · {r.room || "Sin habitación"} ·{" "}
                        {formatDisplayDate(r.arrival)}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {reservationId && (
                <>
                  <p className="text-sm">
                    Reserva:{" "}
                    {item?.reservationId === reservationId
                      ? item?.reservationCode
                      : reservations.data?.find((r) => r.id === reservationId)
                          ?.code}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setReservation("");
                      setMode("fixed");
                    }}
                  >
                    Quitar reserva
                  </Button>
                  <Field label="Fecha del aviso">
                    <select
                      className={input}
                      value={dateMode}
                      onChange={(e) =>
                        setMode(e.target.value as "arrival" | "fixed")
                      }
                    >
                      <option value="fixed">Fecha fija</option>
                      <option value="arrival">
                        Para la llegada (sigue la fecha de la reserva)
                      </option>
                    </select>
                  </Field>
                </>
              )}
            </div>
          )}
          <Field label="Habitación">
            <select
              className={input}
              value={roomId}
              onChange={(e) => setRoom(e.target.value)}
            >
              <option value="">
                {reservationId
                  ? "La habitación de la reserva"
                  : "Sin habitación"}
              </option>
              {rooms.data?.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.roomNumber}
                </option>
              ))}
            </select>
          </Field>
          <ErrorMessage error={rooms.error} />
        </details>
      </fieldset>
      <ErrorMessage error={write.error} />
      <ErrorMessage error={referenceError} />
      {item && (
        <Button
          type="button"
          variant="outline"
          className="h-auto max-w-full whitespace-normal text-left"
          disabled={write.isPending}
          onClick={async () => {
            try {
              const current = await request<{ item: NewsItem }>(
                `/items/${item.kind}/${encodeURIComponent(item.id)}`,
              );
              setFingerprint(current.item.fingerprint);
              setReferenceError(null);
            } catch (e) {
              setReferenceError(e);
            }
          }}
        >
          Actualizar referencia conservando mi texto
        </Button>
      )}
      {uncertain && (
        <p role="status" className="text-sm">
          No pudimos confirmar si se guardó. Reintentá el mismo envío para
          evitar duplicados.
        </p>
      )}
      {!areas.some((a) => config.areas.includes(a as NewsArea)) &&
        areas.length > 0 && (
          <p className="text-sm">
            Se enviará a otras áreas y no aparecerá en tu vista.
          </p>
        )}
      <div className="sticky -bottom-6 -mx-6 flex flex-wrap gap-2 border-t bg-white/95 px-6 py-4 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95">
        <Button
          type="submit"
          disabled={write.isPending || !text.trim() || !areas.length}
        >
          {write.isPending
            ? "Guardando…"
            : uncertain
              ? "Reintentar mismo envío"
              : item
                ? "Guardar cambios"
                : "Guardar novedad"}
        </Button>
        {uncertain ? (
          <Button
            type="button"
            variant="outline"
            disabled={write.isPending}
            onClick={() => onPause(attempt.current!)}
          >
            Cerrar por ahora
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            disabled={write.isPending}
            onClick={onCancel}
          >
            Cancelar
          </Button>
        )}
      </div>
    </form>
  );
}
function Board({
  area,
  item,
  config,
}: {
  area: NewsArea;
  item?: NewsItem;
  config: NewsConfig;
}) {
  const [editing, setEditing] = useState(false),
    [text, setText] = useState(""),
    [validity, setValidity] = useState("today"),
    [date, setDate] = useState(config.today),
    [expectedId, setExpected] = useState<string | null>(null);
  const write = useWrite(),
    attempt = useRef<any>(null),
    definitiveFailure = useRef(false);
  const active = item && newsBucket(item, config.today) === "today";
  const style = areaStyle[area] ?? defaultAreaStyle,
    AreaIcon = style.icon;
  return (
    <section
      className="relative min-w-0 overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900"
      aria-label={"Pizarra de " + areaName(area)}
    >
      <div className={"absolute inset-x-0 top-0 h-1 " + style.line} />
      <div className="space-y-5 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={
                "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl " +
                style.tile +
                " " +
                style.accent
              }
            >
              <AreaIcon aria-hidden="true" className="h-5 w-5" />
            </div>
            <div>
              <h4 className="text-lg font-semibold tracking-tight text-slate-900 dark:text-white">
                {areaName(area)}
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Nota del equipo
              </p>
            </div>
          </div>
          {config.canOperate && !editing && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="min-h-10 gap-2 rounded-lg border-slate-200 bg-white text-slate-700 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
              onClick={() => {
                setEditing(true);
                setText(
                  active ? item!.text.split("\n").slice(1).join("\n") : "",
                );
                setExpected(item?.id ?? null);
                setValidity(
                  active && !item?.endsOn
                    ? "forever"
                    : active && item?.endsOn !== config.today
                      ? "date"
                      : "today",
                );
                setDate(item?.endsOn ?? config.today);
                attempt.current = null;
                write.reset();
              }}
            >
              <Pencil aria-hidden="true" className="h-3.5 w-3.5" />
              Editar pizarra
            </Button>
          )}
        </div>
        {!editing &&
          (active ? (
            <>
              <div className="min-h-24 border-l-2 border-stone-100 pl-4 dark:border-slate-700">
                <p className="whitespace-pre-wrap break-words text-[17px] leading-8 text-slate-800 dark:text-slate-100">
                  {item!.text.split("\n").slice(1).join("\n")}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-100 pt-4 dark:border-slate-800">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                  >
                    {initials(item!.createdByName ?? areaName(area))}
                  </span>
                  <p className="min-w-0 text-xs leading-5 text-slate-500 dark:text-slate-400">
                    <span className="block font-medium text-slate-700 dark:text-slate-200">
                      {item!.createdByName ?? areaName(area)}
                    </span>
                    {formatDisplayDateTime(item!.createdAt)}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-stone-50 px-2.5 py-1 text-[11px] font-medium text-stone-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  <Clock3 aria-hidden="true" className="h-3 w-3" />
                  {item!.endsOn
                    ? item!.endsOn === config.today
                      ? "Vigente hoy"
                      : "Hasta " + formatDisplayDate(item!.endsOn)
                    : "Hasta que se quite"}
                </span>
              </div>
            </>
          ) : (
            <div className="flex min-h-32 items-start gap-3 rounded-xl border border-dashed border-stone-200 bg-stone-50/60 p-4 dark:border-slate-700 dark:bg-slate-950/40">
              <Pin
                aria-hidden="true"
                className="mt-0.5 h-5 w-5 shrink-0 text-stone-400"
              />
              <div>
                <p className="font-medium text-slate-700 dark:text-slate-200">
                  Sin notas vigentes.
                </p>
                <p className="mt-1 max-w-lg text-sm leading-6 text-slate-500 dark:text-slate-400">
                  {config.canOperate
                    ? style.placeholder
                    : "Acá vas a encontrar las indicaciones compartidas por tu equipo."}
                </p>
              </div>
            </div>
          ))}
        {editing && (
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!attempt.current)
                attempt.current = {
                  requestId: crypto.randomUUID(),
                  text,
                  endsOn:
                    validity === "forever"
                      ? null
                      : validity === "today"
                        ? config.today
                        : date,
                  expectedId,
                };
              try {
                await write.mutateAsync({
                  method: "PUT",
                  path: "/boards/" + area,
                  body: attempt.current,
                });
                setEditing(false);
              } catch (error: any) {
                definitiveFailure.current = typeof error?.status === "number";
              }
            }}
          >
            <fieldset
              disabled={write.isPending || !!attempt.current}
              className="space-y-4"
            >
              <Field label={"Notas de " + areaName(area)}>
                <textarea
                  autoFocus
                  className={input + " min-h-40 resize-y text-base leading-7"}
                  placeholder={style.placeholder}
                  value={text}
                  maxLength={2000}
                  onChange={(e) => setText(e.target.value)}
                />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Vigencia">
                  <select
                    className={input}
                    value={validity}
                    onChange={(e) => setValidity(e.target.value)}
                  >
                    <option value="today">Solo hoy</option>
                    <option value="date">Hasta una fecha</option>
                    <option value="forever">Hasta que se quite</option>
                  </select>
                </Field>
                {validity === "date" && (
                  <Field label="Hasta qué fecha">
                    <input
                      type="date"
                      className={input}
                      min={config.today}
                      required
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                    />
                  </Field>
                )}
              </div>
            </fieldset>
            <ErrorMessage error={write.error} />
            {write.isError && (
              <p className="text-sm">
                Tu texto está conservado. Reintentá el mismo envío o consultá si
                se guardó.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                disabled={write.isPending}
                className="gap-2 rounded-lg"
              >
                <Check aria-hidden="true" className="h-4 w-4" />
                {attempt.current ? "Reintentar" : "Guardar pizarra"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={write.isPending}
                onClick={async () => {
                  if (attempt.current) {
                    try {
                      const saved = await request<{ id: string | null }>(
                        "/requests/" + attempt.current.requestId,
                      );
                      if (saved.id) {
                        setEditing(false);
                        return;
                      }
                      if (!definitiveFailure.current) return;
                      const current = await request<NewsItem[]>("/boards");
                      attempt.current = null;
                      setExpected(
                        current.find((b) => b.areas.includes(area))?.id ?? null,
                      );
                      write.reset();
                    } catch {
                      return;
                    }
                  } else setEditing(false);
                }}
              >
                {attempt.current ? "Comprobar y habilitar edición" : "Cancelar"}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Dejá el texto vacío para quitar la pizarra. Las versiones
              anteriores quedan en el historial.
            </p>
          </form>
        )}
      </div>
    </section>
  );
}
function Card({
  item,
  onEdit,
}: {
  item: NewsItem;
  onEdit: (item: NewsItem) => void;
}) {
  const { hasPermission } = useAuth();
  const write = useWrite(),
    [confirm, setConfirm] = useState(false),
    [activity, setActivity] = useState(false);
  const audit = useRead<{
    events: { userName: string; description: string; timestamp: string }[];
  }>(`/items/${item.kind}/${encodeURIComponent(item.id)}`, activity);
  const act = async (action: string) => {
    try {
      await write.mutateAsync({
        method: "POST",
        path: `/items/${item.kind}/${encodeURIComponent(item.id)}/action`,
        body: { action, expectedFingerprint: item.fingerprint },
      });
      setConfirm(false);
    } catch {}
  };
  return (
    <article className={box + " relative shadow-sm"}>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span
          className={
            "inline-flex items-center gap-1.5 rounded-md px-2 py-1 font-medium " +
            (item.isResolved
              ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
              : item.type === "task"
                ? "bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                : "bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300")
          }
        >
          {item.isResolved ? (
            <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
          ) : item.type === "task" ? (
            <ListTodo aria-hidden="true" className="h-3.5 w-3.5" />
          ) : (
            <MessageSquare aria-hidden="true" className="h-3.5 w-3.5" />
          )}
          {item.type === "task"
            ? "Por hacer"
            : item.type === "board"
              ? "Pizarra"
              : "Aviso"}
        </span>
        <span className="inline-flex items-center gap-1">
          <CalendarDays aria-hidden="true" className="h-3.5 w-3.5" />
          {formatDisplayDate(item.startsOn)}
          {item.endsOn && item.endsOn !== item.startsOn
            ? " al " + formatDisplayDate(item.endsOn)
            : !item.endsOn
              ? " · Hasta que se quite"
              : ""}
        </span>
        {item.areas.map((a) => (
          <span
            key={a}
            className="rounded-md border border-slate-100 px-2 py-0.5 text-slate-500 dark:border-slate-800 dark:text-slate-400"
          >
            {areaName(a)}
          </span>
        ))}
      </div>
      <p className="whitespace-pre-wrap break-words text-[15px] leading-7 text-slate-800 dark:text-slate-100">
        {item.text}
      </p>
      {(item.roomNumber || item.reservationCode) && (
        <p className="break-words text-sm">
          {[
            item.roomNumber ? "Hab. " + item.roomNumber : null,
            item.guestName,
            item.reservationCode,
          ]
            .filter(Boolean)
            .join(" · ")}
          {item.dateMode === "arrival" ? " · Para la llegada" : ""}
          {["cancelled", "no_show", "checked_out"].includes(
            item.stayStatus ?? "",
          )
            ? " · Revisar: reserva " +
              ({
                cancelled: "cancelada",
                no_show: "no show",
                checked_out: "con salida realizada",
              }[item.stayStatus as string] ?? item.stayStatus)
            : ""}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {item.createdByName ??
          (item.kind === "alert"
            ? "Alerta de Hospitalidad"
            : "Nota de estadía")}{" "}
        · {formatDisplayDateTime(item.createdAt)}
      </p>
      {item.isResolved && (
        <p className="text-xs">
          Hecho por {item.resolvedBy} ·{" "}
          {item.resolvedAt ? formatDisplayDateTime(item.resolvedAt) : ""}
        </p>
      )}
      {item.withdrawn && (
        <p className="text-xs">Retirada · conservada en el historial</p>
      )}
      <div className="flex flex-wrap items-center gap-1 border-t border-slate-100 pt-3 dark:border-slate-800">
        {item.canComplete && (!item.isResolved || item.kind === "general") && (
          <Button
            size="sm"
            variant={item.isResolved ? "outline" : "default"}
            disabled={write.isPending}
            className="mr-1 min-h-10 gap-1.5 rounded-lg"
            onClick={() => void act(item.isResolved ? "reopen" : "resolve")}
          >
            <Check aria-hidden="true" className="h-3.5 w-3.5" />
            {item.isResolved ? "Reabrir" : "Hecho"}
          </Button>
        )}
        {item.canEdit && !item.withdrawn && item.type !== "board" && (
          <>
            <Button
              variant="ghost"
              size="sm"
              className="min-h-10 gap-1.5 text-slate-600 dark:text-slate-300"
              onClick={() => onEdit(item)}
            >
              <Pencil aria-hidden="true" className="h-3.5 w-3.5" />
              Editar
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={write.isPending}
              onClick={() => setConfirm(!confirm)}
            >
              Retirar
            </Button>
          </>
        )}
        {item.reservationId && (
          <a
            className="text-sm underline self-center"
            href={
              hasPermission("sidebar:/reservations")
                ? "/reservations?view=" + encodeURIComponent(item.reservationId)
                : "/check-in"
            }
          >
            Ver reserva
          </a>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="ml-auto min-h-10 px-2 text-xs text-muted-foreground hover:text-foreground"
          onClick={() => setActivity(!activity)}
        >
          {activity ? "Ocultar actividad" : "Ver actividad"}
        </Button>
      </div>
      {confirm && (
        <div className="text-sm space-y-2">
          <p>Se quitará de las novedades activas y seguirá en el historial.</p>
          <Button
            size="sm"
            variant="outline"
            disabled={write.isPending}
            onClick={() => void act("withdraw")}
          >
            Confirmar retiro
          </Button>
        </div>
      )}

      {activity && (
        <div className="space-y-2 text-xs">
          <ErrorMessage error={audit.error} />
          {audit.data?.events.map((event, n) => (
            <p key={n}>
              {event.userName} · {formatDisplayDateTime(event.timestamp)} ·{" "}
              {event.description}
            </p>
          ))}
          {audit.data?.events.length === 0 && (
            <p>Sin cambios registrados desde Novedades internas.</p>
          )}
        </div>
      )}
      <ErrorMessage error={write.error} />
    </article>
  );
}
export function InternalNews({ initialArea = "", embedded = false }: { initialArea?: NewsArea | ""; embedded?: boolean }) {
  const { hasPermission } = useAuth(),
    [view, setView] = useState<"today" | "upcoming" | "history">("today"),
    [area, setArea] = useState<string>(initialArea),
    [day, setDay] = useState(getArgentinaToday),
    [page, setPage] = useState(1),
    [search, setSearch] = useState(""),
    [modal, setModal] = useState<NewsItem | "new" | null>(null),
    [paused, setPaused] = useState<PendingNews | null>(null),
    [legacy, setLegacy] = useState(false),
    lastDay = useRef(getArgentinaToday());
  const config = useRead<NewsConfig>("/config"),
    boards = useRead<NewsItem[]>("/boards"),
    feed = useRead<{ items: NewsItem[]; total: number; maxPages: number }>(
      `/items?view=${view}&day=${day}&area=${encodeURIComponent(area)}&search=${encodeURIComponent(search)}&page=${page}`,
    );
  useEffect(() => {
    const timer = setInterval(() => {
      const today = getArgentinaToday(),
        previous = lastDay.current;
      setDay((old) => (old === previous ? today : old));
      lastDay.current = today;
    }, 60000);
    return () => clearInterval(timer);
  }, []);
  const list = feed.data?.items ?? [],
    current =
      view === "today"
        ? list.filter((i) => newsBucket(i, day) !== "previous")
        : list,
    previous =
      view === "today"
        ? list.filter((i) => newsBucket(i, day) === "previous")
        : [];
  const boardAreas =
    config.data?.areas.filter((a) =>
      area
        ? a === area
        : boards.data?.some(
            (b) =>
              b.areas.includes(a) &&
              newsBucket(b, config.data!.today) === "today",
          ),
    ) ?? [];
  if (!boardAreas.length && !area && config.data?.areas[0])
    boardAreas.push(config.data.areas[0]);
  const boardPanel = (view === "today" && config.data && (
        <section
          className="min-w-0 overflow-hidden rounded-[20px] border border-amber-200 bg-amber-50/70 shadow-sm lg:col-start-2 lg:row-start-1 dark:border-amber-900/60 dark:bg-amber-950/15"
          aria-label="Pizarra del equipo"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-amber-200 bg-amber-100/80 px-5 py-5 text-amber-950 sm:px-6 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-100">
            <div className="flex items-center gap-3.5">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-amber-300/70 bg-white/70 text-amber-700 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                <Pin aria-hidden="true" className="h-6 w-6 -rotate-12" />
              </span>
              <div>
                <p className="mb-1 text-[10px] font-medium uppercase tracking-[0.18em] text-amber-700 dark:text-amber-300">
                  Indicaciones a mano
                </p>
                <h3 className="text-xl font-semibold tracking-tight sm:text-2xl">
                  Pizarra del equipo
                </h3>
              </div>
            </div>
            <span className="inline-flex items-center gap-2 rounded-full border border-amber-300/70 bg-white/60 px-3 py-1.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full bg-emerald-600 dark:bg-emerald-400"
              />
              Hoy · {formatDisplayDate(config.data.today)}
            </span>
          </div>
          <div className="space-y-4 p-3 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <p className="text-sm leading-6 text-stone-600 dark:text-slate-400">
                Lo importante para tener presente durante el día.
              </p>
              {config.data.areas.length > 1 && !area && (
                <p className="inline-flex items-center gap-1.5 text-xs text-stone-500 dark:text-slate-400">
                  <Users aria-hidden="true" className="h-3.5 w-3.5" />
                  Elegí un área en el filtro para ver su pizarra.
                </p>
              )}
            </div>
            <ErrorMessage error={boards.error} />
            {boards.isPending ? (
              <p role="status" className="px-1 text-sm">
                Consultando pizarras…
              </p>
            ) : (
              <div className="grid min-w-0 gap-4">
                {boardAreas.map((a) => (
                  <Board
                    key={a}
                    area={a}
                    item={boards.data?.find((b) => b.areas.includes(a))}
                    config={config.data!}
                  />
                ))}
              </div>
            )}
          </div>
        </section>
      ));
  return (
    <div className="min-w-0 space-y-6 pb-4" data-testid="internal-news">
      {!embedded && <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="hidden h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-blue-100 bg-blue-50 text-blue-700 sm:flex dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-300">
            <MessageSquare aria-hidden="true" className="h-6 w-6" />
          </div>
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-slate-900 sm:text-[28px] dark:text-white">
              Novedades internas
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Información y pendientes para tus áreas.
            </p>
          </div>
        </div>
      </header>}
      {paused && !modal && (
        <p
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
        >
          Conservamos el envío pendiente en esta pantalla. Podés seguir
          consultando novedades y retomarlo para confirmar el resultado.
        </p>
      )}
      <ErrorMessage error={config.error} />
      {config.isPending && <p role="status">Consultando tus áreas…</p>}
      {config.data && !config.data.areas.length && (
        <p role="status" className="rounded-xl border p-4 text-sm">
          Todavía no hay áreas de novedades asignadas a tu rol. Administración
          puede asignarlas en Permisos.
        </p>
      )}
      <div className={"grid min-w-0 items-start gap-6 " + (boardPanel ? "lg:grid-cols-2" : "")}>
      {boardPanel}
      <section
        aria-label="Novedades del equipo"
        className="min-w-0 overflow-hidden rounded-[20px] border border-sky-200 bg-sky-50/60 shadow-sm lg:col-start-1 lg:row-start-1 dark:border-sky-900/60 dark:bg-sky-950/15"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sky-200 bg-sky-100/70 px-5 py-5 text-sky-950 sm:px-6 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-100">
          <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-sky-200 bg-white/70 text-sky-700 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-300">
            <MessageSquare aria-hidden="true" className="h-6 w-6" />
          </span>
          <div>
            <p className="mb-1 text-[10px] font-medium uppercase tracking-[0.18em] text-sky-700 dark:text-sky-300">Avisos y tareas por fecha</p>
            <h3 className="text-xl font-semibold tracking-tight sm:text-2xl">Novedades</h3>
          </div>
          </div>
        {config.data?.canOperate && (
          <Button
            onClick={() => setModal("new")}
            disabled={!config.data.areas.length}
            className="min-h-11 gap-2 rounded-xl px-4 shadow-sm"
          >
            <Plus aria-hidden="true" className="h-4 w-4" />
            {paused ? "Retomar novedad sin confirmar" : "Nueva novedad"}
          </Button>
        )}
        </div>
        <div className="min-w-0 space-y-5 p-3 sm:p-5">
      <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4 dark:border-slate-800 dark:bg-slate-950">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3 dark:border-slate-800">
          <div
            className="inline-flex max-w-full gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900"
            role="group"
            aria-label="Vista de novedades"
          >
            {(
              [
                ["today", "Hoy", CalendarDays],
                ["upcoming", "Próximas", CalendarClock],
                ["history", "Historial", Archive],
              ] as const
            ).map(([id, label, Icon]) => (
              <Button
                key={id}
                variant="ghost"
                aria-pressed={view === id}
                className={
                  "min-h-10 gap-1.5 rounded-lg px-3 text-sm " +
                  (view === id
                    ? "bg-white text-blue-800 shadow-sm hover:bg-white dark:bg-slate-800 dark:text-blue-200"
                    : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white")
                }
                onClick={() => {
                  setView(id);
                  setPage(1);
                  setLegacy(false);
                }}
              >
                <Icon
                  aria-hidden="true"
                  className="hidden h-4 w-4 min-[380px]:block"
                />
                {label}
              </Button>
            ))}
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="min-h-10 gap-1.5 text-slate-500 dark:text-slate-400"
            onClick={() => {
              void feed.refetch();
              void config.refetch();
              void boards.refetch();
            }}
          >
            <RefreshCw
              aria-hidden="true"
              className={
                "h-3.5 w-3.5 " +
                (feed.isFetching && !feed.isPending ? "animate-spin" : "")
              }
            />
            Actualizar
          </Button>
        </div>
        <div className="grid min-w-0 gap-3 pt-3 min-[380px]:grid-cols-2">
          <Field label="Fecha">
            <input
              className={input}
              type="date"
              value={day}
              onChange={(e) => {
                if (e.target.value) setDay(e.target.value);
                setPage(1);
              }}
            />
          </Field>
          <Field label="Área">
            <select
              className={input}
              value={area}
              onChange={(e) => {
                setArea(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Mis áreas</option>
              {config.data?.areas.map((a) => (
                <option key={a} value={a}>
                  {areaName(a)}
                </option>
              ))}
            </select>
          </Field>
          <div className="min-w-0 min-[380px]:col-span-2">
            <Field label="Buscar novedades">
              <span className="relative block">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400"
                />
                <input
                  className={input + " pl-9"}
                  value={search}
                  placeholder="Texto o habitación…"
                  maxLength={120}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                />
              </span>
            </Field>
          </div>
        </div>
      </div>
      <ErrorMessage error={feed.error} />
      {feed.isPending ? (
        <p role="status">Consultando novedades…</p>
      ) : (
        <>
          <section className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300">
                  <MessageSquare aria-hidden="true" className="h-4 w-4" />
                </span>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {view === "history"
                    ? "Historial de novedades"
                    : view === "upcoming"
                      ? "Novedades próximas"
                      : "Novedades del día"}
                </h3>
              </div>
              <span className="text-xs text-muted-foreground">
                {formatDisplayDate(day)}
              </span>
            </div>
            {!current.length && (
              <div className="flex items-center gap-3 rounded-2xl border border-dashed border-slate-200 bg-white px-5 py-6 dark:border-slate-800 dark:bg-slate-950">
                <MessageSquare
                  aria-hidden="true"
                  className="h-5 w-5 shrink-0 text-slate-300 dark:text-slate-600"
                />
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No hay novedades en esta vista.
                </p>
              </div>
            )}
            <div className="grid gap-3">
              {current.map((i) => (
                <Card key={i.kind + ":" + i.id} item={i} onEdit={setModal} />
              ))}
            </div>
          </section>
          {view === "today" && previous.length > 0 && (
            <section className="min-w-0 space-y-3">
              <div className="flex items-start gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                  <Clock3 aria-hidden="true" className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                    Pendientes anteriores
                  </h3>
                  <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                    Siguen aquí hasta que se marquen hechos.
                  </p>
                </div>
              </div>
              <div className="grid gap-3">
                {previous.map((i) => (
                  <Card key={i.kind + ":" + i.id} item={i} onEdit={setModal} />
                ))}
              </div>
            </section>
          )}
          {feed.data && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <span>
                {feed.data.total}{" "}
                {feed.data.total === 1 ? "novedad" : "novedades"} · página{" "}
                {page}
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-10 rounded-lg"
                  disabled={page === 1}
                  onClick={() => setPage(page - 1)}
                >
                  Anterior
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-10 rounded-lg"
                  disabled={page >= feed.data.maxPages}
                  onClick={() => setPage(page + 1)}
                >
                  Siguiente
                </Button>
              </div>
            </div>
          )}
        </>
      )}
      {view === "history" &&
        hasPermission(HANDOVER_PERMISSION) &&
        hasPermission("sidebar:/hospitality") && (
          <>
            <Button
              variant="outline"
              className="min-h-10 gap-2 rounded-lg"
              onClick={() => setLegacy(!legacy)}
            >
              <Archive aria-hidden="true" className="h-4 w-4" />
              Consultar pases de turno anteriores
            </Button>
            {legacy && <LegacyHandoverHistory />}
          </>
        )}
        </div>
      </section>
      </div>
      <Dialog
        open={!!modal}
        onOpenChange={(open) => {
          if (!open) setModal(null);
        }}
      >
        <DialogContent
          className="max-h-[90dvh] w-[calc(100vw-2rem)] max-w-2xl overflow-y-auto rounded-2xl bg-white dark:bg-slate-950 [&>button:last-child]:hidden"
          onInteractOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>
              {modal === "new" ? "Nueva novedad" : "Editar novedad"}
            </DialogTitle>
            <DialogDescription>
              Agregá las novedades que necesites y compartí cada una con las
              áreas correspondientes.
            </DialogDescription>
          </DialogHeader>
          {modal && config.data && (
            <NewsForm
              key={modal === "new" ? "new" : modal.id}
              config={{ ...config.data, areas: area ? [area as NewsArea, ...config.data.areas.filter(a => a !== area)] : config.data.areas }}
              item={modal === "new" ? undefined : modal}
              retry={modal === "new" ? paused : null}
              onPause={(attempt) => {
                setPaused(attempt);
                setModal(null);
              }}
              onSaved={() => {
                if (modal === "new") setPaused(null);
                setModal(null);
              }}
              onCancel={() => {
                if (modal === "new") setPaused(null);
                setModal(null);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
export function ReservationInternalNews({
  reservationId,
}: {
  reservationId: string;
}) {
  const { hasPermission } = useAuth(),
    enabled =
      hasPermission(NEWS.view) &&
      (hasPermission("sidebar:/reservations") ||
        hasPermission("sidebar:/check-in"));
  const q = useRead<NewsItem[]>(
    "/reservation/" + encodeURIComponent(reservationId),
    enabled,
  );
  if (!enabled || (!q.error && !q.data?.length)) return null;
  return (
    <aside
      className="my-3 min-w-0 space-y-2 rounded-md border bg-amber-50/40 p-3 text-sm dark:bg-amber-950/10"
      aria-label="Novedades internas de esta reserva"
    >
      <h4 className="font-semibold">Novedades internas de esta reserva</h4>
      <ErrorMessage error={q.error} />
      {q.error && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void q.refetch()}
        >
          Reintentar consulta
        </Button>
      )}
      {q.data?.map((i) => (
        <p
          className="whitespace-pre-wrap break-words"
          key={i.kind + ":" + i.id}
        >
          {formatDisplayDate(i.startsOn)} · {i.text}
        </p>
      ))}
      <a className="underline" href="/hospitality/internal-news">
        Abrir Novedades internas
      </a>
    </aside>
  );
}
