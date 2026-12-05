import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/App";
import {
  NEWS,
  NEWS_AREAS,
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
  "w-full min-w-0 max-w-full rounded-md border bg-background px-3 py-2 text-sm";
const box = "min-w-0 space-y-3 rounded-lg border bg-card p-4";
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
  const { user } = useAuth();
  return useQuery<T>({
    queryKey: ["internal-news", user?.id, path],
    queryFn: () => request<T>(path),
    enabled: !!user && enabled,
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
      className="space-y-4"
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
      <fieldset disabled={locked} className="space-y-4 min-w-0">
        <Field label="Qué hay que comunicar">
          <textarea
            autoFocus
            className={input + " min-h-24"}
            value={text}
            maxLength={2000}
            required
            onChange={(e) => setText(e.target.value)}
          />
        </Field>
        <label className="flex gap-2 text-sm">
          <input
            type="checkbox"
            checked={type === "task"}
            onChange={(e) => setType(e.target.checked ? "task" : "notice")}
          />
          Hay algo por hacer (permite marcar Hecho)
        </label>
        <fieldset className="space-y-2">
          <legend className="text-sm mb-2">Para qué áreas</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {Object.entries(NEWS_AREAS).map(([a, label]) => (
              <label key={a} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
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
          className="space-y-3"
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
      <div className="flex flex-wrap gap-2">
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
  return (
    <section
      className={box + " bg-amber-50/40 dark:bg-amber-950/10"}
      aria-label={"Pizarra de " + areaName(area)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-semibold">{areaName(area)}</h4>
        {config.canOperate && !editing && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setEditing(true);
              setText(active ? item!.text.split("\n").slice(1).join("\n") : "");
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
            Editar pizarra
          </Button>
        )}
      </div>
      {!editing &&
        (active ? (
          <>
            <p className="whitespace-pre-wrap break-words text-sm">
              {item!.text.split("\n").slice(1).join("\n")}
            </p>
            <p className="text-xs text-muted-foreground">
              {item!.createdByName} · {formatDisplayDateTime(item!.createdAt)} ·{" "}
              {item!.endsOn
                ? "Hasta " + formatDisplayDate(item!.endsOn)
                : "Hasta que se quite"}
            </p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Sin notas vigentes.</p>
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
            className="space-y-3"
          >
            <Field label={"Notas de " + areaName(area)}>
              <textarea
                className={input + " min-h-24"}
                value={text}
                maxLength={2000}
                onChange={(e) => setText(e.target.value)}
              />
            </Field>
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
          </fieldset>
          <ErrorMessage error={write.error} />
          {write.isError && (
            <p className="text-sm">
              Tu texto está conservado. Reintentá el mismo envío o consultá si
              se guardó.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={write.isPending}>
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
            Dejá el texto vacío para quitar la pizarra. Las versiones anteriores
            quedan en el historial.
          </p>
        </form>
      )}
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
    <article className={box}>
      <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
        <span>
          {item.type === "task"
            ? "Por hacer"
            : item.type === "board"
              ? "Pizarra"
              : "Aviso"}
        </span>
        <span>
          {formatDisplayDate(item.startsOn)}
          {item.endsOn && item.endsOn !== item.startsOn
            ? " al " + formatDisplayDate(item.endsOn)
            : !item.endsOn
              ? " · Hasta que se quite"
              : ""}
        </span>
        {item.areas.map((a) => (
          <span key={a} className="rounded bg-muted px-2 py-0.5">
            {areaName(a)}
          </span>
        ))}
      </div>
      <p className="whitespace-pre-wrap break-words text-sm">{item.text}</p>
      {(item.roomNumber || item.reservationCode) && (
        <p className="break-words text-sm">
          {item.roomNumber ? "Hab. " + item.roomNumber + " · " : ""}
          {item.guestName} {item.reservationCode}
          {item.dateMode === "arrival" ? " · Para la llegada" : ""}
          {["cancelled", "no_show", "checked_out"].includes(
            item.stayStatus ?? "",
          )
            ? " · Revisar: reserva " + item.stayStatus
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
      <div className="flex flex-wrap gap-2">
        {item.canComplete && (!item.isResolved || item.kind === "general") && (
          <Button
            size="sm"
            variant={item.isResolved ? "outline" : "default"}
            disabled={write.isPending}
            onClick={() => void act(item.isResolved ? "reopen" : "resolve")}
          >
            {item.isResolved ? "Reabrir" : "Hecho"}
          </Button>
        )}
        {item.canEdit && !item.withdrawn && item.type !== "board" && (
          <>
            <Button variant="outline" size="sm" onClick={() => onEdit(item)}>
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
      <Button size="sm" variant="ghost" onClick={() => setActivity(!activity)}>
        {activity ? "Ocultar actividad" : "Ver actividad"}
      </Button>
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
export function InternalNews() {
  const { hasPermission } = useAuth(),
    [view, setView] = useState<"today" | "upcoming" | "history">("today"),
    [area, setArea] = useState(""),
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
  return (
    <div className="min-w-0 space-y-5" data-testid="internal-news">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Novedades internas</h2>
          <p className="text-sm text-muted-foreground">
            Lo que tus áreas necesitan saber. Leer un aviso no marca una tarea
            como hecha.
          </p>
        </div>
        {config.data?.canOperate && (
          <Button
            onClick={() => setModal("new")}
            disabled={!config.data.areas.length}
          >
            {paused ? "Retomar novedad sin confirmar" : "Nueva novedad"}
          </Button>
        )}
      </div>
      {paused && !modal && (
        <p role="status" className="text-sm">
          Conservamos el envío pendiente en esta pantalla. Podés seguir
          consultando novedades y retomarlo para confirmar el resultado.
        </p>
      )}
      <ErrorMessage error={config.error} />
      {config.isPending && <p role="status">Consultando tus áreas…</p>}
      {config.data && !config.data.areas.length && (
        <p role="status">
          Todavía no hay áreas de novedades asignadas a tu rol. Administración
          puede asignarlas en Permisos.
        </p>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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
        <Field label="Buscar novedades">
          <input
            className={input}
            value={search}
            maxLength={120}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </Field>
      </div>
      <div
        className="flex flex-wrap gap-2"
        role="group"
        aria-label="Vista de novedades"
      >
        {(
          [
            ["today", "Hoy"],
            ["upcoming", "Próximas"],
            ["history", "Historial"],
          ] as const
        ).map(([id, label]) => (
          <Button
            key={id}
            variant={view === id ? "default" : "outline"}
            aria-pressed={view === id}
            onClick={() => {
              setView(id);
              setPage(1);
              setLegacy(false);
            }}
          >
            {label}
          </Button>
        ))}
        <Button
          variant="ghost"
          onClick={() => {
            void feed.refetch();
            void config.refetch();
            void boards.refetch();
          }}
        >
          Actualizar
        </Button>
      </div>
      {view === "today" && config.data && (
        <section className="space-y-3">
          <h3 className="font-semibold">Pizarra del área · hoy</h3>
          {config.data.areas.length > 1 && (
            <p className="text-sm text-muted-foreground">
              Elegí un área en el filtro para ver o editar su pizarra, aunque no
              tenga notas vigentes.
            </p>
          )}
          <ErrorMessage error={boards.error} />
          {boards.isPending ? (
            <p role="status">Consultando pizarras…</p>
          ) : (
            <div className="grid gap-3 lg:grid-cols-2">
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
        </section>
      )}
      <ErrorMessage error={feed.error} />
      {feed.isPending ? (
        <p role="status">Consultando novedades…</p>
      ) : (
        <>
          <section className="space-y-3">
            <h3 className="font-semibold">
              {view === "history"
                ? "Historial de novedades"
                : view === "upcoming"
                  ? "Novedades próximas"
                  : "Novedades del día"}
            </h3>
            {!current.length && (
              <p className="text-sm text-muted-foreground">
                No hay novedades en esta vista.
              </p>
            )}
            {current.map((i) => (
              <Card key={i.kind + ":" + i.id} item={i} onEdit={setModal} />
            ))}
          </section>
          {view === "today" && previous.length > 0 && (
            <section className="space-y-3">
              <h3 className="font-semibold">Pendientes anteriores</h3>
              <p className="text-sm text-muted-foreground">
                Siguen aquí hasta que se marquen hechos. No bloquean la
                operación.
              </p>
              {previous.map((i) => (
                <Card key={i.kind + ":" + i.id} item={i} onEdit={setModal} />
              ))}
            </section>
          )}
          {feed.data && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span>
                {feed.data.total} novedades · página {page}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                Anterior
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= feed.data.maxPages}
                onClick={() => setPage(page + 1)}
              >
                Siguiente
              </Button>
            </div>
          )}
        </>
      )}
      {view === "history" &&
        hasPermission(HANDOVER_PERMISSION) &&
        hasPermission("sidebar:/hospitality") && (
          <>
            <Button variant="outline" onClick={() => setLegacy(!legacy)}>
              Consultar pases de turno anteriores
            </Button>
            {legacy && <LegacyHandoverHistory />}
          </>
        )}
      <Dialog
        open={!!modal}
        onOpenChange={(open) => {
          if (!open) setModal(null);
        }}
      >
        <DialogContent
          className="max-h-[90dvh] w-[calc(100vw-2rem)] max-w-2xl overflow-y-auto [&>button:last-child]:hidden"
          onInteractOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>
              {modal === "new" ? "Nueva novedad" : "Editar novedad"}
            </DialogTitle>
            <DialogDescription>
              Un solo aviso para todas las áreas seleccionadas. Los avisos
              vencen; las tareas pendientes se conservan.
            </DialogDescription>
          </DialogHeader>
          {modal && config.data && (
            <NewsForm
              key={modal === "new" ? "new" : modal.id}
              config={config.data}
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
