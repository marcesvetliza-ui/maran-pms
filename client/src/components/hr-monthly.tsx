import { isMonthlyNoteEligible, monthRange } from "@shared/hr-monthly";
import { countLeaveDays } from "@shared/hr-organization";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/App";
import { apiRequest } from "@/lib/queryClient";
import { getArgentinaToday } from "@/lib/date-utils";
import { formatDisplayDate, formatDisplayDateTime } from "@shared/date-display";
import {
  isReviewed,
  monthlyDifferences,
  studyNotes,
  type MonthlyData,
  type MonthlyPerson,
  type MonthlyVersion,
} from "@shared/hr-monthly";
import { Button } from "@/components/ui/button";

const base = "/api/hr";
const input =
  "min-w-0 rounded-md border border-input bg-background px-2 py-1.5 text-sm";
const label = "grid min-w-0 gap-1 text-sm";
const table =
  "w-full min-w-[48rem] text-left text-sm [&_th]:p-2 [&_td]:p-2 [&_tr]:border-b";
type Rights = {
  approve: boolean;
  confidential: boolean;
  global: boolean;
  export: boolean;
  busy: boolean;
};
const message = (e: unknown) => {
  const s =
    e instanceof Error ? e.message : "No se pudo completar la operación";
  try {
    return JSON.parse(s.slice(s.indexOf("{"))).message || s;
  } catch {
    return s;
  }
};
function Alert({ error }: { error: unknown }) {
  return error ? (
    <p
      role="alert"
      className="rounded-md border border-destructive p-3 text-sm"
    >
      {message(error)}
    </p>
  ) : null;
}
function useRead<T>(path: string, enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["hr", "monthly", user?.id, path],
    enabled,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    queryFn: async () =>
      (await apiRequest("GET", base + path)).json() as Promise<T>,
  });
}
function useWrite() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (action: {
      method: "POST" | "PUT";
      path: string;
      body: unknown;
    }) => {
      const response = await apiRequest(
        action.method,
        base + action.path,
        action.body,
      );
      return response.status === 204 ? null : response.json();
    },
    onSettled: async () => {
      await client.invalidateQueries({ queryKey: ["hr"] });
    },
  });
}
const hours = (minutes: number) =>
  `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
const eligible = (p: MonthlyPerson) => p.notes.filter(isMonthlyNoteEligible);
function PersonReview({
  person,
  period,
  rights,
}: {
  person: MonthlyPerson;
  period: string;
  rights: Rights;
}) {
  const range = monthRange(period);
  const [draft, setDraft] = useState(() => ({
    sourceHash: person.sourceHash,
    expectedVersion: person.check?.version ?? 0,
    reviewed: true,
    comment: person.check?.comment ?? "",
    selectedNotes:
      person.check?.sourceHash === person.sourceHash
        ? person.check.selectedNotes
        : eligible(person).map((n) => ({ id: n.id, studyText: "" })),
  }));
  const write = useWrite();
  const changed =
    draft.sourceHash !== person.sourceHash ||
    draft.expectedVersion !== (person.check?.version ?? 0);
  const canReview = rights.approve && rights.confidential;
  const [saved, setSaved] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaved(false);
    try {
      const result = await write.mutateAsync({
        method: "PUT",
        path: `/monthly/${period}/employees/${person.id}`,
        body: draft,
      });
      setDraft((d) => ({ ...d, expectedVersion: result.version }));
      setSaved(true);
    } catch {}
  };
  return (
    <section
      className="grid min-w-0 gap-3 rounded-md border p-4"
      aria-label="Revisión del colaborador"
    >
      <div>
        <h3 className="font-semibold">
          {person.name} · Legajo {person.fileNumber}
        </h3>
        <p className="text-sm text-muted-foreground">
          {person.sector} ·{" "}
          {hours(person.days.reduce((s, d) => s + d.minutes, 0))} registrados ·{" "}
          {person.pendingCorrections} correcciones pendientes
        </p>
      </div>
      <p className="text-sm">
        Los minutos registrados y los turnos programados son referencias. No
        calculan haberes, horas extra ni descuentos.
      </p>
      <div className="max-h-64 overflow-auto rounded-md border">
        <table className={table}>
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Registrado</th>
              <th>Programado</th>
              <th>Fichadas</th>
              <th>A revisar</th>
            </tr>
          </thead>
          <tbody>
            {person.days.map((d) => (
              <tr key={d.date}>
                <td>{formatDisplayDate(d.date)}</td>
                <td>{hours(d.minutes)}</td>
                <td>{hours(d.plannedMinutes)}</td>
                <td>{d.punchCount}</td>
                <td>
                  {d.anomalies.join(" · ") ||
                    (!d.punchCount && !d.minutes
                      ? "Sin fichadas; no indica ausencia"
                      : "—")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {changed && (
        <div
          role="status"
          className="grid gap-2 rounded-md border border-amber-400 p-3 text-sm"
        >
          <p>
            Hay datos o una revisión más recientes. Conservamos tu comentario y
            selección. Revisá lo mostrado antes de actualizar el borrador.
          </p>
          <Button
            type="button"
            variant="outline"
            className="justify-self-start"
            onClick={() => {
              setDraft((d) => ({
                ...d,
                sourceHash: person.sourceHash,
                expectedVersion: person.check?.version ?? 0,
                selectedNotes: d.selectedNotes.filter((s) =>
                  eligible(person).some((n) => n.id === s.id),
                ),
              }));
              setSaved(false);
              write.reset();
            }}
          >
            Usar datos actuales conservando el borrador
          </Button>
        </div>
      )}
      <form onSubmit={submit} className="grid min-w-0 gap-3">
        <h4 className="font-medium">Novedades del período</h4>
        <p className="text-sm text-muted-foreground">
          Las solicitudes aprobadas se incluyen en el archivo del estudio. Al
          guardar como revisado, validás también las anotaciones seleccionadas,
          sin cambiar su estado original. Las solicitudes pendientes, rechazadas
          o anuladas quedan fuera.
        </p>
        <p className="text-sm text-muted-foreground">
          Los motivos confidenciales no se exportan automáticamente. Podés
          escribir un detalle administrativo para el estudio.
        </p>
        {!person.notes.length && (
          <p className="text-sm">Sin novedades en este período.</p>
        )}
        {person.notes.map((n) => {
          const selected = draft.selectedNotes.find((s) => s.id === n.id),
            valid = isMonthlyNoteEligible(n);
          return (
            <div
              key={n.id}
              className="grid min-w-0 gap-2 rounded-md border p-3 text-sm"
            >
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={n.approved || !!selected}
                  disabled={
                    n.approved ||
                    !canReview ||
                    !valid ||
                    rights.busy ||
                    write.isPending
                  }
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      selectedNotes: e.target.checked
                        ? [...d.selectedNotes, { id: n.id, studyText: "" }]
                        : d.selectedNotes.filter((s) => s.id !== n.id),
                    }))
                  }
                />
                <span>
                  {n.type} · {formatDisplayDate(n.startOn)} a{" "}
                  {formatDisplayDate(n.endOn)} · {n.state}
                  {n.approved ? " · Solicitud aprobada, ya incluida" : ""}
                  {n.confidential ? " · Confidencial" : ""}
                </span>
              </label>
              {n.training && <p className="text-xs text-muted-foreground">Participación: {n.training.participation}{n.training.durationMinutes===null ? " · Horas sin informar" : " · " + hours(n.training.durationMinutes)}</p>}
              {n.leave && <p className="text-xs text-muted-foreground">
                {n.leave.kind} · {n.leave.rule === "Sin definir" ? "Cómputo sin definir" :
                  `${countLeaveDays(n.startOn > range.from ? n.startOn : range.from, n.endOn < range.to ? n.endOn : range.to, n.leave.rule, n.leave.countedDates)} días en este período (${n.leave.rule})`}
              </p>}
              <p className="whitespace-pre-wrap break-words">{n.description}</p>
              {(selected || n.approved) && valid && (
                <label className={label}>
                  Detalle administrativo para el estudio · {n.type}
                  <textarea
                    className={input}
                    maxLength={500}
                    disabled={!canReview || rights.busy || write.isPending}
                    value={selected?.studyText ?? ""}
                    placeholder={n.confidential ? n.type : n.description}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        selectedNotes: d.selectedNotes.some(
                          (s) => s.id === n.id,
                        )
                          ? d.selectedNotes.map((s) =>
                              s.id === n.id
                                ? { ...s, studyText: e.target.value }
                                : s,
                            )
                          : [
                              ...d.selectedNotes,
                              { id: n.id, studyText: e.target.value },
                            ],
                      }))
                    }
                  />
                </label>
              )}
            </div>
          );
        })}
        <label className={label}>
          Observaciones de RRHH
          <textarea
            className={input}
            maxLength={1500}
            value={draft.comment}
            disabled={!canReview || rights.busy || write.isPending}
            onChange={(e) =>
              setDraft((d) => ({ ...d, comment: e.target.value }))
            }
          />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={draft.reviewed}
            disabled={!canReview || rights.busy || write.isPending}
            onChange={(e) =>
              setDraft((d) => ({ ...d, reviewed: e.target.checked }))
            }
          />
          Revisado para el estudio
        </label>
        <Alert error={write.error} />
        {saved && (
          <p role="status" className="text-sm">
            Revisión guardada. El resto de RRHH sigue disponible.
          </p>
        )}
        {canReview ? (
          <Button
            type="submit"
            disabled={rights.busy || write.isPending || changed}
            className="justify-self-start"
          >
            {write.isPending ? "Guardando…" : "Guardar revisión"}
          </Button>
        ) : (
          <p className="text-sm">
            La validación requiere aprobación y acceso confidencial de RRHH.
          </p>
        )}
      </form>
    </section>
  );
}

function Versions({
  month,
  versions,
  rights,
  refresh,
}: {
  month: MonthlyData;
  versions: MonthlyVersion[];
  rights: Rights;
  refresh: () => void;
}) {
  const [selected, setSelected] = useState("");
  const snapshot = useRead<{
    id: string;
    revision: number;
    month: MonthlyData;
    comment: string;
  }>("/monthly/reports/" + selected, !!selected);
  const client = useQueryClient();
  const [comment, setComment] = useState("");
  const [attempt, setAttempt] = useState<{
    period: string;
    requestId: string;
    expectedFingerprint: string;
    comment: string;
  } | null>(null);
  const request = useRef<typeof attempt>(null);
  const create = useMutation({
    mutationFn: async (body: NonNullable<typeof attempt>) =>
      (await apiRequest("POST", base + "/monthly/reports", body)).json(),
    onSettled: async () => {
      await client.invalidateQueries({ queryKey: ["hr"] });
    },
  });
  const delivery = useWrite();
  const [deliveryNote, setDeliveryNote] = useState("");
  const delivered = versions.find((v) => v.id === selected)?.delivered;
  const canPrepare = rights.approve && rights.export;
  useEffect(() => {
    const confirmed =
      attempt &&
      versions.find(
        (v) =>
          (v as MonthlyVersion & { requestId?: string }).requestId ===
          attempt.requestId,
      );
    if (confirmed) {
      setSelected(confirmed.id);
      setAttempt(null);
      request.current = null;
      setComment("");
      create.reset();
    }
  }, [versions, attempt]);
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const body = request.current ?? {
      period: month.period,
      requestId: crypto.randomUUID(),
      expectedFingerprint: month.fingerprint,
      comment,
    };
    request.current = body;
    setAttempt(body);
    try {
      const r = await create.mutateAsync(body);
      setSelected(r.id);
      request.current = null;
      setAttempt(null);
      setComment("");
    } catch {}
  };
  const diff = snapshot.data
    ? monthlyDifferences(snapshot.data.month, month)
    : [];
  return (
    <section className="grid min-w-0 gap-3 rounded-md border p-4">
      <h3 className="font-semibold">Versiones para el estudio</h3>
      <p className="text-sm">
        Podés preparar una versión con observaciones o revisiones pendientes.
        Cada archivo conserva los datos de esa versión; los cambios posteriores
        se guardan en otra. Descargar no marca el envío y no se manda ningún
        correo desde aquí.
      </p>
      {canPrepare && (
        <form onSubmit={save} className="grid gap-2">
          <label className={label}>
            Observaciones de esta versión
            <textarea
              className={input}
              value={comment}
              maxLength={1500}
              disabled={!!attempt || rights.busy || create.isPending}
              onChange={(e) => setComment(e.target.value)}
            />
          </label>
          <Alert error={create.error} />
          <div className="flex flex-wrap gap-2">
            <Button disabled={rights.busy || create.isPending} type="submit">
              {create.isPending
                ? "Preparando…"
                : attempt
                  ? "Reintentar el mismo envío"
                  : "Guardar nueva versión del mes"}
            </Button>
            {attempt && !create.isPending && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setAttempt(null);
                  request.current = null;
                  create.reset();
                  refresh();
                }}
              >
                Consultar historial y empezar otro intento
              </Button>
            )}
          </div>
        </form>
      )}
      {!versions.length && (
        <p className="text-sm text-muted-foreground">
          Todavía no hay versiones guardadas para este mes.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {versions.map((v) => (
          <Button
            key={v.id}
            variant={v.id === selected ? "default" : "outline"}
            onClick={() => {
              setSelected(v.id);
              setDeliveryNote("");
              delivery.reset();
            }}
          >
            Versión {v.revision} · {v.reviewed}/{v.people} revisados ·{" "}
            {v.delivered ? "Entregada" : "Preparada"}
          </Button>
        ))}
      </div>
      <Alert error={snapshot.error} />
      {selected && snapshot.isPending && <p role="status">Cargando versión…</p>}
      {snapshot.data && (
        <div className="grid min-w-0 gap-3 text-sm">
          <p>
            Versión {snapshot.data.revision} · Guardada el{" "}
            {formatDisplayDateTime(snapshot.data.month.generatedAt)} ·{" "}
            {snapshot.data.comment || "Sin observaciones generales"}
          </p>
          <p>
            {diff.length
              ? `${diff.length} colaboradores tienen cambios respecto de esta versión.`
              : "La revisión actual coincide con esta versión."}
          </p>
          {!!diff.length && (
            <details>
              <summary className="cursor-pointer font-medium">
                Ver diferencias
              </summary>
              <ul className="mt-2 list-disc pl-5">
                {diff.map((d) => (
                  <li key={d.id}>
                    {d.name}: {d.changes.join(" · ")}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {rights.export && (
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["summary", "Descargar resumen"],
                  ["notes", "Descargar novedades validadas"],
                  ["attendance", "Descargar asistencia detallada"],
                ] as const
              ).map(([kind, text]) => (
                <Button asChild variant="outline" key={kind}>
                  <a
                    href={`${base}/monthly/reports/${selected}/export?kind=${kind}`}
                  >
                    {text}
                  </a>
                </Button>
              ))}
            </div>
          )}
          <div className="max-h-64 overflow-auto rounded-md border">
            <table className={table}>
              <thead>
                <tr>
                  <th>Colaborador</th>
                  <th>Tipo</th>
                  <th>Validación</th>
                  <th>Detalle que se exporta</th>
                </tr>
              </thead>
              <tbody>
                {snapshot.data.month.people.flatMap((p) =>
                  studyNotes(p).map((n) => (
                    <tr key={p.id + n.id}>
                      <td>{p.name}</td>
                      <td>{n.type}</td>
                      <td>{n.validation}</td>
                      <td className="whitespace-pre-wrap break-words">
                        {n.studyText}
                      </td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
          {delivered ? (
            <p role="status">
              Marcada como entregada el {formatDisplayDateTime(delivered.at)}{" "}
              por {delivered.by}. {delivered.note}
            </p>
          ) : (
            rights.approve && (
              <form
                className="grid gap-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await delivery.mutateAsync({
                      method: "POST",
                      path: `/monthly/reports/${selected}/delivered`,
                      body: { note: deliveryNote },
                    });
                  } catch {}
                }}
              >
                <label className={label}>
                  Referencia de entrega (opcional)
                  <input
                    className={input}
                    maxLength={500}
                    value={deliveryNote}
                    onChange={(e) => setDeliveryNote(e.target.value)}
                    disabled={rights.busy || delivery.isPending}
                  />
                </label>
                <Alert error={delivery.error} />
                <Button
                  type="submit"
                  variant="outline"
                  className="justify-self-start"
                  disabled={rights.busy || delivery.isPending}
                >
                  Marcar esta versión como entregada
                </Button>
              </form>
            )
          )}
        </div>
      )}
    </section>
  );
}
function Month({ period, rights }: { period: string; rights: Rights }) {
  const q = useRead<{ month: MonthlyData; versions: MonthlyVersion[] }>(
    "/monthly?period=" + period,
  );
  const [selected, setSelected] = useState("");
  const [search, setSearch] = useState("");
  const data = q.data;
  const person = data?.month.people.find((p) => p.id === selected);
  return (
    <div className="grid min-w-0 gap-3">
      <Alert error={q.error} />
      {q.isPending && <p role="status">Preparando la revisión del mes…</p>}
      {data && (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <label className={label}>
              Buscar colaborador o legajo
              <input
                className={input}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <Button
              variant="outline"
              disabled={q.isFetching}
              onClick={() => void q.refetch()}
            >
              Actualizar mes
            </Button>
            <p className="text-sm">
              {data.month.people.filter(isReviewed).length}/
              {data.month.people.length} revisados ·{" "}
              {data.month.people.reduce(
                (s, p) =>
                  s + p.notes.filter((n) => n.state === "pendiente").length,
                0,
              )}{" "}
              solicitudes pendientes
            </p>
          </div>
          <p className="text-sm text-muted-foreground">
            Los días sin fichadas son datos por completar, no ausencias
            automáticas. Revisar o guardar una versión no bloquea la carga
            diaria ni el mes siguiente.
          </p>
          <div className="max-h-[28rem] overflow-auto rounded-md border">
            <table className={table}>
              <thead>
                <tr>
                  <th>Legajo / colaborador</th>
                  <th>Sector</th>
                  <th>Tiempo registrado</th>
                  <th>A revisar</th>
                  <th>Novedades validadas</th>
                  <th>Revisión</th>
                  <th>Acción</th>
                </tr>
              </thead>
              <tbody>
                {data.month.people
                  .filter((p) =>
                    (p.name + " " + p.fileNumber + " " + p.sector)
                      .toLocaleLowerCase("es")
                      .includes(search.toLocaleLowerCase("es")),
                  )
                  .map((p) => (
                    <tr key={p.id}>
                      <td>
                        {p.fileNumber} · {p.name}
                      </td>
                      <td>{p.sector}</td>
                      <td>
                        {hours(p.days.reduce((s, d) => s + d.minutes, 0))}
                      </td>
                      <td>
                        {p.days.filter((d) => d.anomalies.length).length} días ·{" "}
                        {p.pendingCorrections} correcciones
                      </td>
                      <td>{studyNotes(p).length}</td>
                      <td>
                        {isReviewed(p)
                          ? "Revisado"
                          : p.check?.reviewed
                            ? "Cambios posteriores"
                            : "Pendiente"}
                      </td>
                      <td>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setSelected(p.id)}
                        >
                          Revisar
                        </Button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          {!data.month.people.length && (
            <p className="text-sm">
              No hay colaboradores para este período y tu alcance.
            </p>
          )}
          {person && (
            <PersonReview
              key={person.id}
              person={person}
              period={period}
              rights={rights}
            />
          )}
          {rights.global && rights.confidential && (
            <Versions
              month={data.month}
              versions={data.versions}
              rights={rights}
              refresh={() => void q.refetch()}
            />
          )}
        </>
      )}
    </div>
  );
}
export function HrMonthly({ rights }: { rights: Rights }) {
  const [period, setPeriod] = useState(getArgentinaToday().slice(0, 7));
  return (
    <div className="grid min-w-0 gap-4">
      <div>
        <h2 className="text-lg font-semibold">
          Revisión mensual y novedades para el estudio
        </h2>
        <p className="text-sm text-muted-foreground">
          Revisá asistencia y novedades, prepará versiones y descargá los
          archivos para el estudio.
        </p>
      </div>
      <label className={label + " max-w-64"}>
        Mes de revisión
        <input
          type="month"
          className={input}
          value={period}
          min="1900-01"
          max="2199-12"
          onChange={(e) => {
            if (e.target.value) setPeriod(e.target.value);
          }}
        />
      </label>
      <Month key={period} period={period} rights={rights} />
    </div>
  );
}
