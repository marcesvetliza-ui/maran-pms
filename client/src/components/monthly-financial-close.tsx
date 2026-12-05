import { MonthlyCloseReport } from "./monthly-close-report";
import { FileDown, BarChart3, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/App";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { getArgentinaToday } from "@/lib/date-utils";
import { formatHotelDateTime } from "@/lib/hotelTime";
import { formatDisplayDate } from "@shared/date-display";
import {
  MONTHLY_CLOSE_PERMISSION,
  type ClosePayload,
  type CloseSection,
  type FinancialCloseVersion,
  type CloseDifference,
} from "@shared/monthlyFinancialClose";
const root = "/api/monthly-financial-close";
type Preview = {
  data: ClosePayload;
  fingerprint: string;
  latest: Omit<
    FinancialCloseVersion,
    "payload" | "period" | "requestId"
  > | null;
  changed: boolean;
  observedAt: string;
};
type Approval = {
  requestId: string;
  period: string;
  fingerprint: string;
  expectedVersion: number;
  reviewed: true;
  note: string;
  reason: string;
};
async function request(path: string, body?: unknown) {
  const r = await fetch(root + path, {
    credentials: "include",
    ...(body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  if (!r.ok) {
    let message = "No se pudo completar la revisión mensual";
    try {
      message = (await r.json()).message || message;
    } catch {}
    throw Object.assign(new Error(message), { status: r.status });
  }
  return r.json();
}
function store(key: string, value: unknown) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {}
}
function restore<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(sessionStorage.getItem(key) || "null") ?? fallback;
  } catch {
    return fallback;
  }
}
const valueLabel = (value: string | null, unit: string) =>
  value === null
    ? "—"
    : unit === "money"
      ? new Intl.NumberFormat("es-AR", {
          style: "currency",
          currency: "ARS",
        }).format(Number(value))
      : unit === "percent"
        ? `${value}%`
        : Number(value).toLocaleString("es-AR");
function ErrorBox({ error }: { error: unknown }) {
  return error ? (
    <p
      role="alert"
      className="rounded border border-destructive p-3 text-sm text-destructive"
    >
      {(error as Error).message}
    </p>
  ) : null;
}
function PageControls({
  page,
  count,
  onChange,
}: {
  page: number;
  count: number;
  onChange: (n: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Button
        variant="outline"
        size="sm"
        disabled={page === 1}
        onClick={() => onChange(page - 1)}
      >
        Anterior
      </Button>
      <span>
        Página {page} · {count} registros
      </span>
      <Button
        variant="outline"
        size="sm"
        disabled={page * 25 >= count}
        onClick={() => onChange(page + 1)}
      >
        Siguiente
      </Button>
    </div>
  );
}
const statusLabel = (v: string) =>
  (
    ({
      pending: "Pendiente",
      partial: "Parcial",
      reconciled: "Conciliado",
      review: "Revisar",
      excluded: "Excluido",
      company: "Empresa",
      agency: "Agencia",
      guest: "Huésped",
      actual: "Realizado",
      forecast: "Proyectado",
      active: "Vigente",
      closed: "Cerrado",
      fiscal: "Comprobante fiscal",
      non_fiscal: "Comprobante no fiscal",
      unclassified: "Sin clasificar",
      other: "Otros",
      recepcion: "Recepción",
      restaurant: "Restaurante",
      eventos: "Eventos",
      spa: "SPA",
    }) as Record<string, string>
  )[v] ?? v;
function Evidence({ section }: { section: CloseSection }) {
  const [search, setSearch] = useState(""),
    [page, setPage] = useState(1),
    q = search.toLocaleLowerCase("es");
  const filtered = section.evidence.filter((r) =>
    (r.label + " " + r.id + " " + r.status).toLocaleLowerCase("es").includes(q),
  );
  return (
    <details className="space-y-3 rounded border p-3">
      <summary className="cursor-pointer text-sm font-medium">
        Ver orígenes · {section.evidence.length} registros
      </summary>
      <label className="block space-y-1 text-sm">
        <span>Buscar en {section.label}</span>
        <Input
          aria-label={`Buscar en ${section.label}`}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
      </label>
      <p className="text-xs text-muted-foreground">
        Los importes de referencia describen cada origen; no son importes
        adicionales para sumar al cierre.
      </p>
      <ul className="space-y-2">
        {filtered.slice((page - 1) * 25, page * 25).map((r) => (
          <li
            key={r.id}
            className="min-w-0 break-words rounded bg-muted/30 p-3 text-sm"
          >
            <p className="font-medium">{r.label}</p>
            <p>
              {r.date
                ? `${r.date.length === 10 ? formatDisplayDate(r.date) : r.date} · `
                : ""}
              {statusLabel(r.status) || "Sin estado"} ·{" "}
              {valueLabel(r.amount, "money")}
            </p>
          </li>
        ))}
      </ul>
      <PageControls page={page} count={filtered.length} onChange={setPage} />
    </details>
  );
}
function DataSections({ payload }: { payload: ClosePayload }) {
  return (
    <div className="space-y-5">
      {payload.sections.map((section) => (
        <section
          key={section.id}
          className="min-w-0 space-y-4 rounded-lg border p-4"
        >
          <h3 className="text-lg font-semibold">{section.label}</h3>
          <p className="text-sm text-muted-foreground">{section.criterion}</p>
          <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {section.metrics.map((m) => (
              <div key={m.key} className="rounded bg-muted/30 p-3">
                <dt className="text-sm text-muted-foreground">{m.label}</dt>
                <dd className="break-words text-lg font-semibold">
                  {valueLabel(m.value, m.unit)}
                </dd>
              </div>
            ))}
          </dl>
          {section.warnings.length > 0 && (
            <div className="rounded border border-amber-300 bg-amber-50/40 p-3 dark:bg-amber-950/20">
              <ul className="list-disc space-y-1 pl-4 text-sm">
                {section.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </div>
          )}
          <Evidence section={section} />
        </section>
      ))}
    </div>
  );
}
function Difference({ difference }: { difference: CloseDifference }) {
  const [page, setPage] = useState(1);
  return (
    <article className="space-y-3 rounded border p-3">
      <h4 className="font-semibold">{difference.label}</h4>
      {difference.criterionChanged && (
        <p>Se modificó el criterio del informe.</p>
      )}
      {difference.rankingsChanged && <p>Se modificaron los rankings o sus datos de origen.</p>}
      {difference.warningsChanged && (
        <p>Se modificaron las observaciones del informe.</p>
      )}
      {difference.metrics.map((m, i) => (
        <p className="text-sm" key={i}>
          {m.label}: {valueLabel(m.before, m.unit)} →{" "}
          {valueLabel(m.after, m.unit)}
        </p>
      ))}
      {difference.records.length > 0 && (
        <details>
          <summary className="cursor-pointer">
            {difference.records.length} registros agregados, retirados o
            modificados
          </summary>
          <p className="my-2 text-sm text-muted-foreground">
            También se muestran cambios de origen que se compensan y no
            modifican el total.
          </p>
          <ul className="space-y-2">
            {difference.records.slice((page - 1) * 25, page * 25).map((r) => (
              <li key={r.id} className="break-words text-sm">
                {r.label} ·{" "}
                {
                  {
                    added: "Agregado",
                    removed: "Retirado",
                    changed: "Modificado",
                  }[r.change]
                }{" "}
                · {valueLabel(r.before, "money")} →{" "}
                {valueLabel(r.after, "money")}
              </li>
            ))}
          </ul>
          <PageControls
            page={page}
            count={difference.records.length}
            onChange={setPage}
          />
        </details>
      )}
    </article>
  );
}

function MonthReview({ period }: { period: string }) {
  const { user } = useAuth(),
    qc = useQueryClient(),
    key = `financial-close:${user?.id}:${period}`;
  const [draft, setDraft] = useState(() =>
      restore(key + ":draft", { note: "", reason: "" }),
    ),
    [attempt, setAttemptState] = useState<Approval | null>(() =>
      restore(key + ":attempt", null),
    );
  const [reviewed, setReviewed] = useState(false),
    [selected, setSelected] = useState(""),
    [compare, setCompare] = useState(false),
    [success, setSuccess] = useState(""),
    [downloadError, setDownloadError] = useState<Error | null>(null),
    [downloading, setDownloading] = useState(false);
  const setAttempt = (v: Approval | null) => {
    setAttemptState(v);
    store(key + ":attempt", v);
  };
  const changeDraft = (v: typeof draft) => {
    setDraft(v);
    store(key + ":draft", v);
  };
  const preview = useQuery<Preview>({
    queryKey: [root, period, "preview"],
    queryFn: () => request("/preview?period=" + period),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const history = useQuery<Array<Omit<FinancialCloseVersion, "payload">>>({
    queryKey: [root, period, "versions"],
    queryFn: () => request("/versions?period=" + period),
    refetchOnWindowFocus: false,
  });
  const saved = useQuery<FinancialCloseVersion>({
    queryKey: [root, "saved", selected],
    queryFn: () => request("/versions/" + selected),
    enabled: !!selected,
    staleTime: Infinity,
  });
  const comparison = useQuery<{
    changed: boolean;
    differences: CloseDifference[];
    provisionalChanged: boolean;
  }>({
    queryKey: [root, period, "comparison", selected],
    queryFn: () => request("/versions/" + selected + "/compare"),
    enabled: !!selected && compare,
    refetchOnWindowFocus: false,
  });
  useEffect(() => setReviewed(false), [preview.dataUpdatedAt]);
  const approve = useMutation({
    mutationFn: (body: Approval) => request("/approve", body),
    onSuccess: async (r: FinancialCloseVersion) => {
      setAttempt(null);
      setReviewed(false);
      setSuccess(
        `Versión ${r.version} guardada. La operación diaria continúa habilitada.`,
      );
      setSelected(r.id);
      setCompare(false);
      qc.setQueryData([root, "saved", r.id], r);
      await qc.invalidateQueries({ queryKey: [root, period] });
    },
    onError: (e: any) => {
      if ([400, 409].includes(e.status)) {
        setAttempt(null);
        setReviewed(false);
      }
    },
  });
  const download = async (format: "xlsx" | "json" | "pdf") => {
    if (!selected) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      const r = await fetch(`${root}/versions/${selected}/export.${format}`, {
        credentials: "include",
      });
      if (!r.ok) throw Error("No se pudo descargar la versión guardada");
      const url = URL.createObjectURL(await r.blob()),
        a = document.createElement("a");
      a.href = url;
      a.download = `cierre-${period}-v${saved.data!.version}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setDownloadError(e as Error);
    } finally {
      setDownloading(false);
    }
  };
  const current = preview.data,
    payload = selected
      ? saved.error
        ? null
        : saved.data?.payload
      : preview.error
        ? null
        : current?.data;
  const refresh = () => {
    setReviewed(false);
    setSuccess("");
    void preview.refetch();
    void history.refetch();
    if (compare) void comparison.refetch();
  };
  return (
    <div className="min-w-0 space-y-5">
      <header className="space-y-4 rounded-2xl bg-[#17324d] p-5 text-white sm:p-6">
        <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-[0.16em] text-blue-200"><BarChart3 aria-hidden="true" className="h-4 w-4"/>Administración · informe mensual</div>
        <h2 className="text-3xl font-semibold tracking-tight">Cierre mensual</h2>
        <p className="max-w-3xl text-sm leading-6 text-blue-100">
          Guardá lo revisado del mes con sus criterios y observaciones.
          Reservas, cobros, facturación y correcciones siguen habilitados.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              setSelected("");
              setCompare(false);
            }}
          >
            Datos actuales
          </Button>
          <Button
            variant="secondary"
            disabled={preview.isFetching || approve.isPending}
            onClick={refresh}
          >
            <RefreshCw aria-hidden="true" className="mr-2 h-4 w-4"/>Actualizar informe
          </Button>
        </div>
      </header>
      {success && (
        <p role="status" className="rounded border p-3">
          {success}
        </p>
      )}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-950">
        <h3 className="font-semibold">Versiones guardadas · {period}</h3>
        <ErrorBox error={history.error} />
        {history.data?.length === 0 && (
          <p className="text-sm text-muted-foreground">
            Todavía no hay versiones aprobadas para este mes.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {history.data?.map((v) => (
            <Button
              key={v.id}
              variant={selected === v.id ? "default" : "outline"}
              onClick={() => {
                setSelected(v.id);
                setCompare(false);
              }}
            >
              Versión {v.version}
            </Button>
          ))}
        </div>
        {current?.latest && !selected && (
          <p className="text-sm">
            Última versión: {current.latest.version} ·{" "}
            {current.changed
              ? "Hay diferencias respecto de los datos actuales."
              : "Los datos actuales coinciden con esa versión."}
          </p>
        )}
      </section>
      {selected ? (
        <>
          <ErrorBox error={saved.error} />
          {saved.isFetching && <p>Cargando la versión guardada…</p>}
          {saved.data && !saved.error && (
            <section className="space-y-3 rounded border p-4">
              <h3 className="font-semibold">
                Versión {saved.data.version} · lectura del informe guardado
              </h3>
              <p className="text-sm">
                Revisó {saved.data.createdBy} ·{" "}
                {formatHotelDateTime(saved.data.createdAt)}
              </p>
              <p className="whitespace-pre-wrap text-sm">
                Observaciones:{" "}
                {saved.data.note || "Sin observaciones adicionales."}
              </p>
              {saved.data.reason && (
                <p className="whitespace-pre-wrap text-sm">
                  Motivo de esta versión: {saved.data.reason}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button disabled={downloading} onClick={()=>download("pdf")}>
                  <FileDown aria-hidden="true" className="mr-2 h-4 w-4"/>Descargar PDF guardado
                </Button>
                <Button
                  variant="outline"
                  disabled={downloading}
                  onClick={() => download("xlsx")}
                >
                  Descargar Excel guardado
                </Button>
                <Button
                  variant="outline"
                  disabled={downloading}
                  onClick={() => download("json")}
                >
                  Descargar respaldo del informe
                </Button>
                <Button
                  variant="outline"
                  disabled={comparison.isFetching}
                  onClick={() => {
                    if (compare) void comparison.refetch();
                    setCompare(true);
                  }}
                >
                  Comparar con datos actuales
                </Button>
              </div>
              <ErrorBox error={downloadError} />
            </section>
          )}
        </>
      ) : (
        <>
          <ErrorBox error={preview.error} />
          {preview.isFetching && (
            <p>Consultando los registros originales del mes…</p>
          )}
          {current && !preview.error && (
            <p className="text-sm text-muted-foreground">
              Consulta de datos: {formatHotelDateTime(current.observedAt)}.
              Actualizá para revisar nuevas cargas.
            </p>
          )}
        </>
      )}
      {selected && compare && (
        <section className="space-y-3 rounded border p-4">
          <h3 className="font-semibold">Cambios desde esta versión</h3>
          <ErrorBox error={comparison.error} />
          {comparison.isFetching && <p>Comparando…</p>}
          {comparison.data && !comparison.error && !comparison.isFetching && (
            <>
              {!comparison.data.changed && (
                <p>Sin diferencias con los datos actuales.</p>
              )}
              {comparison.data.provisionalChanged && (
                <p>Cambió la condición de revisión provisoria del mes.</p>
              )}
              {comparison.data.differences.map((d) => (
                <Difference key={d.section + selected} difference={d} />
              ))}
            </>
          )}
        </section>
      )}
      {payload && (
        <>
          {payload.provisional && (
            <p className="rounded border border-amber-300 p-3 text-sm">
              Mes en curso o futuro: esta revisión es provisoria. Podés guardar
              otra versión cuando corresponda.
            </p>
          )}
          <MonthlyCloseReport key={"report:"+(selected||preview.dataUpdatedAt)} payload={payload}/>
          <details open={payload.schemaVersion===1} className="min-w-0 rounded-2xl border p-4 sm:p-5">
            <summary className="cursor-pointer font-semibold">Detalle administrativo y registros de origen</summary>
            <p className="my-3 text-sm text-muted-foreground">Criterios, indicadores y evidencia de esta versión. Los importes de referencia no se vuelven a sumar.</p>
            <DataSections key={selected || preview.dataUpdatedAt} payload={payload}/>
          </details>
        </>
      )}
      {!selected && current && !preview.error && (
        <form
          aria-label="Aprobar revisión mensual"
          className="space-y-4 rounded-2xl border border-blue-100 bg-blue-50/30 p-5 dark:border-blue-950 dark:bg-blue-950/10"
          onSubmit={(e) => {
            e.preventDefault();
            if (!reviewed || preview.isFetching || attempt) return;
            const body: Approval = {
              requestId: crypto.randomUUID(),
              period,
              fingerprint: current.fingerprint,
              expectedVersion: current.latest?.version ?? 0,
              reviewed: true,
              note: draft.note,
              reason: draft.reason,
            };
            setAttempt(body);
            approve.mutate(body);
          }}
        >
          <h3 className="text-lg font-semibold">Guardar versión revisada</h3>
          <p className="text-sm text-muted-foreground">
            Los avisos y pendientes pueden quedar documentados. Esta aprobación
            conserva una versión del informe y no restringe ninguna operación.
          </p>
          <fieldset
            disabled={!!attempt || approve.isPending}
            className="min-w-0 space-y-3"
          >
            <label className="block space-y-1 text-sm">
              <span>Observaciones de la revisión</span>
              <Textarea
                aria-label="Observaciones de la revisión"
                maxLength={4000}
                rows={4}
                value={draft.note}
                onChange={(e) =>
                  changeDraft({ ...draft, note: e.target.value })
                }
              />
            </label>
            {current.latest && (
              <label className="block space-y-1 text-sm">
                <span>Motivo de la nueva versión</span>
                <Textarea
                  aria-label="Motivo de la nueva versión"
                  maxLength={1500}
                  rows={2}
                  value={draft.reason}
                  onChange={(e) =>
                    changeDraft({ ...draft, reason: e.target.value })
                  }
                />
              </label>
            )}
            <label className="flex items-start gap-2 text-sm">
              <input
                aria-label="Revisé los criterios, importes y observaciones de este informe"
                type="checkbox"
                className="mt-1"
                checked={reviewed}
                onChange={(e) => setReviewed(e.target.checked)}
              />
              <span>
                Revisé los criterios, importes y observaciones de este informe.
              </span>
            </label>
            <Button
              type="submit"
              disabled={
                !reviewed ||
                preview.isFetching ||
                (!!current.latest && draft.reason.trim().length < 3)
              }
            >
              Aprobar versión {(current.latest?.version ?? 0) + 1}
            </Button>
          </fieldset>
        </form>
      )}
      <ErrorBox error={approve.error} />
      {attempt && (
        <div className="space-y-3 rounded border p-4">
          <p className="text-sm">
            Hay un envío pendiente de confirmación. Reintentá el mismo envío
            para comprobar o completar su resultado sin duplicar versiones.
          </p>
          <Button
            disabled={approve.isPending}
            onClick={() => approve.mutate(attempt)}
          >
            Reintentar la misma aprobación
          </Button>
        </div>
      )}
    </div>
  );
}
export function MonthlyFinancialClose() {
  const { hasPermission, user } = useAuth(),
    [period, setPeriod] = useState(getArgentinaToday().slice(0, 7)),
    valid = /^20\d{2}-(0[1-9]|1[0-2])$/.test(period);
  if (!hasPermission(MONTHLY_CLOSE_PERMISSION))
    return <p>No tenés acceso a la revisión mensual.</p>;
  return (
    <div className="min-w-0 space-y-5">
      <label className="block max-w-xs space-y-1 text-sm">
        <span>Mes a revisar</span>
        <Input
          aria-label="Mes a revisar"
          type="month"
          min="2000-01"
          max="2099-12"
          value={period}
          onChange={(e) => setPeriod(e.target.value)}
        />
      </label>
      {valid ? (
        <MonthReview key={user?.id + ":" + period} period={period} />
      ) : (
        <p>Elegí un mes válido para continuar.</p>
      )}
    </div>
  );
}
