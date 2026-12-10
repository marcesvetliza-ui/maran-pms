import { cloneElement, useId, useEffect, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Plus,
  Pencil,
  CalendarDays,
  Pin,
  RefreshCw,
} from "lucide-react";
import { useAuth } from "@/App";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { formatDisplayDate, formatDisplayDateTime } from "@shared/date-display";
import {
  NEWS,
  NEWS_AREAS,
  areaPermission,
  type NewsArea,
  type NewsConfig,
} from "@shared/internalNews";
import {
  BOARD_ROOT,
  boardBucket,
  emptyBoardForm,
  boardCreate,
  boardEdit,
  type BoardItem,
  type BoardForm,
  type BoardHistory,
} from "@shared/boardItems";
const input =
  "w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60 dark:[color-scheme:dark] dark:border-slate-600 dark:bg-slate-950 dark:text-slate-100";
async function request<T>(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const r = await fetch(BOARD_ROOT + path, {
    method,
    credentials: "include",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal,
  });
  if (!r.ok) {
    const b = await r.json().catch(() => ({}));
    throw Object.assign(Error(b.message || "No se pudo confirmar el cambio"), {
      status: r.status,
    });
  }
  return r.json();
}
function useBoardRead<T>(path: string, enabled = true) {
  const { user, hasPermission } = useAuth();
  const scope = Object.keys(NEWS_AREAS)
    .filter((a) => hasPermission(areaPermission(a as NewsArea)))
    .join(",");
  return useQuery<T>({
    queryKey: [
      "internal-news",
      user?.id,
      user?.role,
      scope,
      hasPermission(NEWS.view),
      hasPermission(NEWS.operate),
      "board-items",
      path,
    ],
    queryFn: ({ signal }) => request<T>(path, "GET", undefined, signal),
    enabled: !!user && enabled && hasPermission(NEWS.view),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: 60000,
  });
}
function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactElement<{ id?: string }>;
}) {
  const id = useId();
  return (
    <div className="grid min-w-0 gap-1.5 text-sm">
      <label htmlFor={id}>{label}</label>
      {cloneElement(children, { id })}
    </div>
  );
}
function Dates({
  item,
}: {
  item: Pick<BoardItem, "dateMode" | "startsOn" | "endsOn">;
}) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
      <CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {item.dateMode === "none"
        ? "Sin vencimiento"
        : item.startsOn === item.endsOn
          ? formatDisplayDate(item.startsOn!)
          : formatDisplayDate(item.startsOn!) +
            " al " +
            formatDisplayDate(item.endsOn!)}
    </span>
  );
}
function Row({
  item,
  onEdit,
}: {
  item: BoardItem;
  onEdit: (i: BoardItem) => void;
}) {
  const qc = useQueryClient(),
    attempt = useRef<any>(null);
  const write = useMutation({
    mutationFn: () => {
      if (!attempt.current)
        attempt.current = {
          requestId: crypto.randomUUID(),
          expectedVersion: item.version,
          action: item.isCompleted ? "reopen" : "complete",
        };
      return request(
        "/" + item.area + "/" + item.id + "/action",
        "POST",
        attempt.current,
      );
    },
    onSuccess: () => {
      attempt.current = null;
      void qc.invalidateQueries({ queryKey: ["internal-news"] });
    },
    onError: (e: any) => {
      if (e.status >= 400 && e.status < 500) attempt.current = null;
    },
  });
  return (
    <li className="min-w-0 border-b border-slate-100 py-3 last:border-0 dark:border-slate-800">
      <div className="flex min-w-0 items-start gap-2">
        <button
          type="button"
          role="checkbox"
          aria-checked={item.isCompleted}
          aria-label={
            (item.isCompleted
              ? "Reabrir indicación: "
              : "Finalizar indicación: ") + item.text
          }
          disabled={!item.canComplete || write.isPending}
          className="flex min-h-11 min-w-11 shrink-0 items-start justify-center pt-1.5 disabled:opacity-50"
          onClick={() => write.mutate()}
        >
          <span
            className={
              "flex h-7 w-7 items-center justify-center rounded-full border-2 " +
              (item.isCompleted
                ? "border-blue-600 bg-blue-600 text-white dark:border-blue-500 dark:bg-blue-500"
                : "border-slate-400 bg-transparent dark:border-slate-500")
            }
          >
            {item.isCompleted && (
              <Check className="h-4 w-4" aria-hidden="true" />
            )}
          </span>
        </button>
        <div className="min-w-0 flex-1 space-y-1 pt-1">
          <p
            className={
              "whitespace-pre-wrap break-words text-base leading-6 " +
              (item.isCompleted
                ? "text-slate-500 line-through dark:text-slate-400"
                : "text-slate-900 dark:text-slate-100")
            }
          >
            {item.text}
          </p>
          <Dates item={item} />
          {item.note && (
            <details className="text-sm">
              <summary className="w-fit cursor-pointer text-slate-500 dark:text-slate-400">
                Nota
              </summary>
              <p className="mt-1 whitespace-pre-wrap break-words text-slate-600 dark:text-slate-300">
                {item.note}
              </p>
            </details>
          )}
          {item.isCompleted && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {item.completedBy || "Finalizada"}
              {item.completedAt
                ? " · " + formatDisplayDateTime(item.completedAt)
                : ""}
            </p>
          )}
        </div>
        {item.canEdit && (
          <Button
            variant="ghost"
            size="icon"
            className="min-h-11 min-w-11 shrink-0"
            aria-label={"Editar indicación: " + item.text}
            onClick={() => onEdit(item)}
          >
            <Pencil className="h-4 w-4" />
          </Button>
        )}
      </div>
      {write.isError && (
        <div
          role="alert"
          className="ml-11 space-y-2 rounded-lg border border-destructive/40 p-2 text-sm"
        >
          <p>{write.error.message}</p>
          <Button
            size="sm"
            variant="outline"
            disabled={write.isPending}
            onClick={() =>
              attempt.current
                ? write.mutate()
                : qc.invalidateQueries({ queryKey: ["internal-news"] })
            }
          >
            {attempt.current
              ? "Reintentar la misma acción"
              : "Actualizar indicación"}
          </Button>
        </div>
      )}
    </li>
  );
}
function Area({
  area,
  items,
  config,
  onEdit,
  onAdd,
}: {
  area: NewsArea;
  items: BoardItem[];
  config: NewsConfig;
  onEdit: (i: BoardItem) => void;
  onAdd: (a: NewsArea) => void;
}) {
  const [showHistory, setShowHistory] = useState(false),
    [page, setPage] = useState(1);
  const history = useBoardRead<BoardHistory>(
      "/" + area + "/history?page=" + page,
      showHistory,
    ),
    active = items.filter((i) => boardBucket(i, config.today) === "active"),
    upcoming = items.filter((i) => boardBucket(i, config.today) === "upcoming");
  return (
    <section
      aria-label={"Pizarra de " + NEWS_AREAS[area]}
      className="min-w-0 rounded-2xl border border-stone-200 bg-white p-3 sm:p-4 dark:border-slate-700 dark:bg-slate-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2 dark:border-slate-800">
        <h4 className="text-lg font-semibold">{NEWS_AREAS[area]}</h4>
        {config.canOperate && (
          <Button
            variant="ghost"
            size="sm"
            className="min-h-10 gap-1"
            onClick={() => onAdd(area)}
            aria-label={"Agregar indicación en " + NEWS_AREAS[area]}
          >
            <Plus className="h-4 w-4" />
            Agregar
          </Button>
        )}
      </div>
      {active.length ? (
        <ul className="min-w-0">
          {active.map((i) => (
            <Row key={i.id} item={i} onEdit={onEdit} />
          ))}
        </ul>
      ) : (
        <p className="py-5 text-sm text-slate-500 dark:text-slate-400">
          Sin indicaciones vigentes.
        </p>
      )}
      {upcoming.length > 0 && (
        <details className="border-t border-slate-100 pt-3 dark:border-slate-800">
          <summary className="cursor-pointer text-sm font-medium">
            Próximas ({upcoming.length})
          </summary>
          <ul>
            {upcoming.map((i) => (
              <Row key={i.id} item={i} onEdit={onEdit} />
            ))}
          </ul>
        </details>
      )}
      <details
        className="mt-2 border-t border-slate-100 pt-3 dark:border-slate-800"
        onToggle={(e) => setShowHistory(e.currentTarget.open)}
      >
        <summary className="cursor-pointer text-sm text-slate-500 dark:text-slate-400">
          Finalizadas y anteriores
          {history.data ? " (" + history.data.total + ")" : ""}
        </summary>
        {showHistory && (
          <div className="mt-2">
            {history.isPending ? (
              <p role="status" className="py-3 text-sm">
                Consultando historial…
              </p>
            ) : history.isError ? (
              <p role="alert" className="text-sm">
                No se pudo consultar el historial.{" "}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => history.refetch()}
                >
                  Reintentar
                </Button>
              </p>
            ) : (
              <>
                <ul>
                  {history.data?.items.map((i) => (
                    <Row key={i.id} item={i} onEdit={onEdit} />
                  ))}
                </ul>
                {!history.data?.items.length && (
                  <p className="py-3 text-sm text-slate-500">
                    No hay indicaciones anteriores.
                  </p>
                )}
                {history.data && history.data.maxPages > 1 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={page === 1}
                      onClick={() => setPage((p) => p - 1)}
                    >
                      Anterior
                    </Button>
                    <span>
                      {page} / {history.data.maxPages}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={page >= history.data.maxPages}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      Siguiente
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </details>
    </section>
  );
}
type EditorValue = { area: NewsArea; item: BoardItem | null };
function Editor({
  value,
  config,
  open,
  onOpen,
  onDone,
}: {
  value: EditorValue;
  config: NewsConfig;
  open: boolean;
  onOpen: (o: boolean) => void;
  onDone: () => void;
}) {
  const [area, setArea] = useState(value.area),
    [form, setForm] = useState<BoardForm>(() =>
      value.item
        ? {
            text: value.item.text,
            note: value.item.note,
            dateMode: value.item.dateMode,
            startsOn: value.item.startsOn,
            endsOn: value.item.endsOn,
          }
        : emptyBoardForm(),
    ),
    [version, setVersion] = useState(value.item?.version ?? 0),
    [validation, setValidation] = useState(""),
    [latest, setLatest] = useState<BoardItem | null>(null),
    [loading, setLoading] = useState(false);
  const qc = useQueryClient(),
    attempt = useRef<any>(null);
  const write = useMutation({
    mutationFn: async () => {
      if (!attempt.current) {
        const requestId = crypto.randomUUID();
        attempt.current = value.item
          ? boardEdit.parse({ ...form, requestId, expectedVersion: version })
          : boardCreate.parse({ ...form, requestId });
      }
      return request<{ id: string }>(
        "/" + area + (value.item ? "/" + value.item.id : ""),
        value.item ? "PUT" : "POST",
        attempt.current,
      );
    },
    onSuccess: () => {
      attempt.current = null;
      void qc.invalidateQueries({ queryKey: ["internal-news"] });
      onDone();
    },
    onError: (e: any) => {
      if (e.status >= 400 && e.status < 500) attempt.current = null;
    },
  });
  const dirty =
    JSON.stringify(form) !==
    JSON.stringify(
      value.item
        ? {
            text: value.item.text,
            note: value.item.note,
            dateMode: value.item.dateMode,
            startsOn: value.item.startsOn,
            endsOn: value.item.endsOn,
          }
        : emptyBoardForm(),
    );
  useEffect(() => {
    if (!dirty && !attempt.current) return;
    const prevent = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [dirty, write.isPending, write.isError]);
  const change = <K extends keyof BoardForm>(key: K, v: BoardForm[K]) =>
    setForm((f) => ({ ...f, [key]: v }));
  async function checkSaved() {
    if (!attempt.current) return;
    setLoading(true);
    try {
      const result = await request<{ id: string | null }>(
        "/operations/" + attempt.current.requestId,
      );
      if (result.id) {
        attempt.current = null;
        void qc.invalidateQueries({ queryKey: ["internal-news"] });
        onDone();
      }
    } catch (e: any) {
      setValidation(e.message);
    } finally {
      setLoading(false);
    }
  }
  async function compare() {
    if (!value.item) return;
    setLoading(true);
    try {
      setLatest(
        (await request<{ item: BoardItem }>("/" + area + "/" + value.item.id))
          .item,
      );
    } catch (e: any) {
      setValidation(e.message);
    } finally {
      setLoading(false);
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!write.isPending) onOpen(v);
      }}
    >
      <DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {value.item ? "Editar indicación" : "Nueva indicación"}
          </DialogTitle>
          <DialogDescription>
            Cada indicación tiene su propio texto y vigencia.
          </DialogDescription>
        </DialogHeader>
        <form
          className="min-w-0 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setValidation("");
            if (!attempt.current) {
              const parsed = (value.item ? boardEdit : boardCreate).safeParse({
                ...form,
                requestId: crypto.randomUUID(),
                ...(value.item ? { expectedVersion: version } : {}),
              });
              if (!parsed.success) {
                setValidation(parsed.error.issues[0].message);
                return;
              }
            }
            write.mutate();
          }}
        >
          <fieldset
            disabled={write.isPending || !!attempt.current}
            className="min-w-0 space-y-4"
          >
            {!value.item && config.areas.length > 1 && (
              <Field label="Área de la indicación">
                <select
                  className={input}
                  value={area}
                  onChange={(e) => setArea(e.target.value as NewsArea)}
                >
                  {config.areas.map((a) => (
                    <option key={a} value={a}>
                      {NEWS_AREAS[a]}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="Indicación">
              <textarea
                autoFocus
                required
                className={input + " min-h-24 resize-y text-base"}
                maxLength={2000}
                value={form.text}
                onChange={(e) => change("text", e.target.value)}
                placeholder="Escribí una indicación…"
              />
            </Field>
            <Field label="Nota (opcional)">
              <textarea
                className={input + " min-h-20 resize-y"}
                maxLength={2000}
                value={form.note}
                onChange={(e) => change("note", e.target.value)}
                placeholder="Agregar nota"
              />
            </Field>
            <Field label="Vigencia de esta indicación">
              <select
                className={input}
                value={form.dateMode}
                onChange={(e) => {
                  const dateMode = e.target.value as BoardForm["dateMode"];
                  setForm((f) => ({
                    ...f,
                    dateMode,
                    startsOn:
                      dateMode === "none" ? null : (f.startsOn ?? config.today),
                    endsOn:
                      dateMode === "none"
                        ? null
                        : dateMode === "day"
                          ? (f.startsOn ?? config.today)
                          : (f.endsOn ?? f.startsOn ?? config.today),
                  }));
                }}
              >
                <option value="none">Sin vencimiento</option>
                <option value="day">Una fecha</option>
                <option value="range">Rango de fechas</option>
              </select>
            </Field>
            {form.dateMode === "day" && (
              <Field label="Fecha de la indicación">
                <input
                  className={input}
                  type="date"
                  required
                  value={form.startsOn ?? ""}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      startsOn: e.target.value,
                      endsOn: e.target.value,
                    }))
                  }
                />
              </Field>
            )}
            {form.dateMode === "range" && (
              <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                <Field label="Desde">
                  <input
                    className={input}
                    type="date"
                    required
                    value={form.startsOn ?? ""}
                    onChange={(e) => change("startsOn", e.target.value)}
                  />
                </Field>
                <Field label="Hasta">
                  <input
                    className={input}
                    type="date"
                    required
                    min={form.startsOn ?? undefined}
                    value={form.endsOn ?? ""}
                    onChange={(e) => change("endsOn", e.target.value)}
                  />
                </Field>
              </div>
            )}
          </fieldset>
          {(validation || write.isError) && (
            <div
              role="alert"
              className="rounded-lg border border-destructive/40 p-3 text-sm"
            >
              {validation || write.error?.message}
            </div>
          )}
          {write.isError && attempt.current && (
            <p className="text-sm text-slate-500">
              El resultado del envío es incierto. Tu borrador está conservado.
              Reintentá el mismo envío o comprobá si se guardó.
            </p>
          )}
          {write.isError &&
            (write.error as any)?.status === 409 &&
            value.item &&
            !latest && (
              <Button
                variant="outline"
                type="button"
                disabled={loading}
                onClick={compare}
              >
                Ver versión actual sin perder mi borrador
              </Button>
            )}
          {latest && (
            <section className="space-y-2 rounded-lg border bg-muted p-3 text-sm">
              <p className="font-medium">
                Versión actual · {latest.updatedByName}
              </p>
              <p className="whitespace-pre-wrap break-words">{latest.text}</p>
              {latest.note && (
                <p className="whitespace-pre-wrap break-words">{latest.note}</p>
              )}
              <Dates item={latest} />
              <p>
                Tu borrador sigue arriba. Revisalo antes de usar esta versión
                como base.
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setVersion(latest.version);
                  setLatest(null);
                  write.reset();
                }}
              >
                Usar esta versión como base de mi borrador
              </Button>
            </section>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              className="min-h-11"
              disabled={write.isPending || loading || !!latest}
            >
              {write.isPending
                ? "Guardando…"
                : attempt.current
                  ? "Reintentar el mismo envío"
                  : "Guardar indicación"}
            </Button>
            {attempt.current && (
              <Button
                type="button"
                variant="outline"
                disabled={write.isPending || loading}
                onClick={checkSaved}
              >
                Comprobar envío
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={write.isPending}
              onClick={() => onOpen(false)}
            >
              Dejar para después
            </Button>
            {!attempt.current && (
              <Button
                type="button"
                variant="ghost"
                disabled={write.isPending}
                onClick={onDone}
              >
                Descartar borrador
              </Button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
export function BoardWorkspace({
  config,
  selectedArea,
  visible,
}: {
  config: NewsConfig;
  selectedArea: string;
  visible: boolean;
}) {
  const data = useBoardRead<BoardItem[]>("", visible),
    [editor, setEditor] = useState<EditorValue | null>(null),
    [open, setOpen] = useState(false);
  const group = config.areas.filter((a) =>
    selectedArea ? a === selectedArea : data.data?.some((i) => i.area === a),
  );
  if (!group.length && !selectedArea && config.areas[0])
    group.push(config.areas[0]);
  const edit = (item: BoardItem) => {
    if (editor) {
      setOpen(true);
      return;
    }
    setEditor({ area: item.area, item });
    setOpen(true);
  };
  const add = (area: NewsArea) => {
    if (editor) {
      setOpen(true);
      return;
    }
    setEditor({ area, item: null });
    setOpen(true);
  };
  return (
    <>
      {editor && !open && (
        <div
          role="status"
          className="min-w-0 lg:col-span-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100"
        >
          Hay una indicación de Pizarra sin terminar.{" "}
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
            Retomar indicación
          </Button>
        </div>
      )}
      {visible && (
        <section
          aria-label="Pizarra del equipo"
          className="min-w-0 overflow-hidden rounded-[20px] border border-amber-200 bg-amber-50/70 shadow-sm lg:col-start-2 lg:row-start-1 dark:border-amber-900/60 dark:bg-amber-950/15"
        >
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-200 bg-amber-100/80 p-5 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-100">
            <div className="flex items-center gap-3">
              <Pin aria-hidden="true" className="h-6 w-6" />
              <div>
                <h3 className="text-xl font-semibold">Pizarra del equipo</h3>
                <p className="text-xs">
                  Indicaciones independientes ·{" "}
                  {formatDisplayDate(config.today)}
                </p>
              </div>
            </div>
            {config.canOperate && config.areas.length > 0 && (
              <Button
                className="min-h-11 gap-1"
                onClick={() =>
                  add((selectedArea as NewsArea) || config.areas[0])
                }
              >
                <Plus className="h-4 w-4" />
                Agregar indicación
              </Button>
            )}
          </header>
          <div className="min-w-0 space-y-4 p-3 sm:p-5">
            <p className="text-sm text-stone-600 dark:text-slate-300">
              Cada punto se edita y se finaliza por separado, con su propia
              vigencia.
            </p>
            {data.isPending ? (
              <p role="status">Consultando indicaciones…</p>
            ) : data.isError ? (
              <p role="alert">
                No se pudo consultar la Pizarra.{" "}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => data.refetch()}
                >
                  <RefreshCw className="mr-1 h-3 w-3" />
                  Reintentar
                </Button>
              </p>
            ) : (
              group.map((a) => (
                <Area
                  key={a}
                  area={a}
                  config={config}
                  items={(data.data ?? []).filter((i) => i.area === a)}
                  onEdit={edit}
                  onAdd={add}
                />
              ))
            )}
          </div>
        </section>
      )}
      {editor && (
        <Editor
          value={editor}
          config={config}
          open={open}
          onOpen={setOpen}
          onDone={() => {
            setEditor(null);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}
