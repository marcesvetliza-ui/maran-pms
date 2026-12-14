import { useState, type FormEvent } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/App";
import { apiRequest, handleSessionExpired } from "@/lib/queryClient";
import { getArgentinaToday } from "@/lib/date-utils";
import { formatDisplayDate, formatDisplayDateTime } from "@shared/date-display";
import { HR_ACCESS, sectors } from "@shared/hr";
import { parseClockCsv, type ClockRecord } from "@shared/hr-attendance";
import { addCalendarDays } from "@shared/nightAuditDate";
import { Button } from "@/components/ui/button";
import { HrClockIdentityImport } from "./hr-clock-identity-import";

type Person = {
  id: string;
  name: string;
  sector: string;
  fileNumber: string;
  modality?: string;
};
type Contract = {
  id: string;
  employeeId?: string;
  data: {
    kind: string;
    startsOn: string;
    endsOn: string | null;
    position: string;
  };
  version: number;
  active: boolean;
};
type Daily = {
  date: string;
  generatedAt: string;
  people: Person[];
  notes: Array<{
    id: string;
    employeeId: string;
    type: string;
    startOn: string;
    endOn: string;
  }>;
  contracts: Contract[];
  shifts: Array<{
    id: string;
    employeeId: string;
    startsAt: string;
    endsAt: string;
    note: string;
  }>;
  attendanceVisible: boolean;
  attendance: Array<{
    employeeId: string;
    present: boolean;
    since: string | null;
    minutes: number;
    anomalies: string[];
    fresh?: boolean;
    punches: Array<{
      id: string;
      at: string;
      direction: string;
      origin: string;
    }>;
    corrections: Array<{
      id: string;
      at: string | null;
      direction: string | null;
      reason: string;
      actorId: string;
      state: string;
      decidedBy: string | null;
    }>;
  }>;
};
type Source = {
  id: string;
  name: string;
  active: boolean;
  lastReceivedAt: string | null;
};
const style = "h-9 w-full rounded-md border bg-background px-2 text-sm";
function useRead<T>(path: string, enabled = true, poll = false) {
  const query = useQuery({
    queryKey: ["hr", path],
    enabled,
    queryFn: async ({ signal }) => {
      const r = await fetch("/api/hr" + path, {
        signal,
        credentials: "include",
        cache: "no-store",
      });
      if (r.status === 401) handleSessionExpired();
      if (!r.ok)
        throw Object.assign(
          new Error("No se pudo actualizar esta información"),
          { status: r.status },
        );
      return r.json() as Promise<T>;
    },
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchInterval: poll ? 60000 : false,
  });
  return {
    ...query,
    data:
      query.isError && [401, 403, 404].includes((query.error as any)?.status)
        ? undefined
        : query.data,
  };
}
const hours = (n: number) => `${Math.floor(n / 60)} h ${n % 60} min`;
const errorText = (e: unknown) => {
  if (!(e instanceof Error)) return "No se pudo completar la operación";
  try {
    return JSON.parse(e.message.replace(/^\d+:\s*/, "")).message ?? e.message;
  } catch {
    return e.message;
  }
};
const alert = (e: unknown) =>
  e ? (
    <p
      role="alert"
      className="rounded-md border border-destructive p-3 text-sm"
    >
      {errorText(e)}
    </p>
  ) : null;
function useSave() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (a: {
      path: string;
      body: unknown;
      method?: "POST" | "PUT";
    }) => {
      const r = await apiRequest(
        a.method ?? "POST",
        "/api/hr" + a.path,
        a.body,
      );
      return r.status === 204 ? null : r.json();
    },
    onSuccess: () => client.invalidateQueries({ queryKey: ["hr"] }),
  });
}
function formValues(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  return new FormData(event.currentTarget);
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
function Field({
  label,
  name,
  type = "text",
  required = false,
  value,
}: {
  label: string;
  name: string;
  type?: string;
  required?: boolean;
  value?: string;
}) {
  return (
    <label className="grid min-w-0 gap-1 text-sm">
      {label}
      <input
        className={style}
        name={name}
        type={type}
        required={required}
        defaultValue={value}
      />
    </label>
  );
}
function PeopleSelect({ people }: { people: Person[] }) {
  return (
    <label className="grid gap-1 text-sm">
      Colaborador
      <select className={style} name="employeeId" required defaultValue="">
        <option value="">Elegí un colaborador</option>
        {people.map((e) => (
          <option key={e.id} value={e.id}>
            {e.name} · {e.fileNumber}
          </option>
        ))}
      </select>
    </label>
  );
}
function Panel({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="min-w-0 rounded-xl border bg-card p-4">
      <h2 className="mb-3 font-semibold">{title}</h2>
      {children}
    </section>
  );
}
function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

export function HrDashboard({
  open,
  pending,
}: {
  open: (id: string) => void;
  pending?: { notes: unknown[]; documents: unknown[] };
}) {
  const [date, setDate] = useState(getArgentinaToday),
    [sector, setSector] = useState("");
  const q = useRead<Daily>("/dashboard?date=" + date, true, true);
  const d = q.isError ? undefined : q.data;
  const people = (d?.people ?? []).filter(
      (e) => !sector || e.sector === sector,
    ),
    ids = new Set(people.map((e) => e.id));
  const notes = d?.notes.filter((n) => ids.has(n.employeeId)) ?? [],
    shifts = d?.shifts.filter((s) => ids.has(s.employeeId)) ?? [],
    attendance = d?.attendance.filter((a) => ids.has(a.employeeId)) ?? [];
  const ending =
    d?.contracts.filter(
      (c) =>
        ids.has(c.employeeId!) &&
        c.data.endsOn &&
        c.data.endsOn >= date &&
        c.data.endsOn <= addCalendarDays(date, 30),
    ) ?? [];
  const current =
    d?.contracts.filter(
      (c) =>
        ids.has(c.employeeId!) &&
        c.data.startsOn <= date &&
        (!c.data.endsOn || c.data.endsOn >= date),
    ) ?? [];
  const name = (id: string) =>
    people.find((e) => e.id === id)?.name ?? "Colaborador";
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">El día en RRHH</h2>
          <p className="text-sm text-muted-foreground">
            Personas, novedades y próximos vencimientos.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <label className="grid gap-1 text-sm">
            Fecha
            <input
              className={style}
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value || getArgentinaToday())}
            />
          </label>
          <label className="grid gap-1 text-sm">
            Sector
            <select
              className={style}
              value={sector}
              onChange={(e) => setSector(e.target.value)}
            >
              <option value="">Todos mis sectores</option>
              {sectors.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <Button variant="outline" onClick={() => void q.refetch()}>
            Actualizar
          </Button>
        </div>
      </div>
      {alert(q.error)}
      {q.isPending && <p role="status">Cargando resumen de RRHH…</p>}
      {d && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              [
                "Presencia registrada",
                d.attendanceVisible
                  ? attendance.filter((a) => a.present).length
                  : "Sin permiso",
              ],
              [
                "Turnos programados",
                d.attendanceVisible ? shifts.length : "Sin permiso",
              ],
              ["Novedades vigentes", notes.length],
              ["Contratos próximos a vencer", ending.length],
            ].map(([label, count]) => (
              <div key={label} className="rounded-xl border bg-card p-4">
                <p className="text-sm text-muted-foreground">{label}</p>
                <p className="mt-1 text-3xl font-semibold">{count}</p>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            Actualizado: {formatDisplayDateTime(d.generatedAt)} · Los turnos
            indican lo previsto. La presencia depende de fichadas recibidas; una
            entrada incompleta o desactualizada requiere revisión.
          </p>
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <Panel title="Presencia y horarios">
              {!d.attendanceVisible ? (
                <Empty>Necesitás permiso para consultar asistencia.</Empty>
              ) : !attendance.length ? (
                <Empty>
                  Vinculá colaboradores y recibí fichadas para consultar la
                  presencia. No se presume por el turno ni por el acceso al PMS.
                </Empty>
              ) : (
                <div className="grid gap-2">
                  {attendance
                    .filter(
                      (a) =>
                        a.present || a.anomalies.length || a.punches.length,
                    )
                    .map((a) => (
                      <div
                        key={a.employeeId}
                        className="rounded-md border p-3 text-sm"
                      >
                        <button
                          className="font-medium text-primary underline"
                          onClick={() => open(a.employeeId)}
                        >
                          {name(a.employeeId)}
                        </button>
                        <p>
                          {a.present
                            ? `Ingreso: ${formatDisplayDateTime(a.since!)} · Presencia registrada`
                            : a.anomalies.length
                              ? "Revisar fichadas"
                              : "Sin ingreso abierto"}{" "}
                          · {hours(a.minutes)} registradas
                        </p>
                        {a.anomalies.length > 0 && (
                          <p className="mt-1 text-amber-700 dark:text-amber-300">
                            {a.anomalies.join(" · ")}
                          </p>
                        )}
                      </div>
                    ))}
                  {!attendance.some(
                    (a) => a.present || a.anomalies.length || a.punches.length,
                  ) && (
                    <Empty>
                      No hay fichadas para este día. Esto no significa que no
                      haya personas en el hotel.
                    </Empty>
                  )}
                </div>
              )}
            </Panel>
            <Panel title="Novedades de hoy">
              {notes.length ? (
                notes.map((n) => (
                  <div key={n.id} className="border-b py-2 text-sm">
                    <button
                      className="font-medium text-primary underline"
                      onClick={() => open(n.employeeId)}
                    >
                      {name(n.employeeId)}
                    </button>
                    <p>
                      {n.type} · {formatDisplayDate(n.startOn)} al{" "}
                      {formatDisplayDate(n.endOn)}
                    </p>
                  </div>
                ))
              ) : (
                <Empty>Sin novedades vigentes dentro de tu alcance.</Empty>
              )}
            </Panel>
            <Panel title="Contratados y extras">
              {current.length ? (
                current.map((c) => (
                  <div key={c.id} className="border-b py-2 text-sm">
                    <button
                      className="font-medium text-primary underline"
                      onClick={() => open(c.employeeId!)}
                    >
                      {name(c.employeeId!)}
                    </button>
                    <p>
                      {c.data.kind} ·{" "}
                      {c.data.position || "Sin puesto informado"}
                    </p>
                  </div>
                ))
              ) : (
                <Empty>
                  No hay contratos vigentes registrados para esta fecha.
                </Empty>
              )}
            </Panel>
            <Panel title="Próximos 30 días">
              {ending.length ? (
                ending.map((c) => (
                  <div key={c.id} className="border-b py-2 text-sm">
                    <button
                      className="font-medium text-primary underline"
                      onClick={() => open(c.employeeId!)}
                    >
                      {name(c.employeeId!)}
                    </button>
                    <p>
                      Vence el {formatDisplayDate(c.data.endsOn!)} ·{" "}
                      {c.data.kind}
                    </p>
                  </div>
                ))
              ) : (
                <Empty>
                  No hay contratos que venzan en los próximos 30 días.
                </Empty>
              )}
              <p className="mt-3 text-xs text-muted-foreground">
                Un vencimiento genera un aviso; no da de baja a la persona
                automáticamente.
              </p>
            </Panel>
            {d.attendanceVisible && (
              <Panel title="Turnos previstos">
                {shifts.length ? (
                  shifts.map((s) => (
                    <div key={s.id} className="border-b py-2 text-sm">
                      <button
                        className="font-medium text-primary underline"
                        onClick={() => open(s.employeeId)}
                      >
                        {name(s.employeeId)}
                      </button>
                      <p>
                        {formatDisplayDateTime(s.startsAt)} →{" "}
                        {formatDisplayDateTime(s.endsAt)}
                      </p>
                    </div>
                  ))
                ) : (
                  <Empty>Sin turnos programados.</Empty>
                )}
              </Panel>
            )}
            <Panel title="Pendientes de RRHH">
              <p className="text-sm">
                {pending
                  ? `${pending.notes.length} seguimientos o solicitudes · ${pending.documents.length} pendientes documentales`
                  : "Consultando pendientes…"}
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                Abrí la pestaña Pendientes para resolverlos.
              </p>
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}

export function EmployeeContracts({ id, busy }: { id: string; busy: boolean }) {
  const { hasPermission } = useAuth();
  const q = useRead<Contract[]>("/employees/" + id + "/contracts"),
    save = useSave();
  const [editing, setEditing] = useState<Contract | null>(null),
    [show, setShow] = useState(false);
  const can = hasPermission(HR_ACCESS.edit);
  return (
    <div className="grid gap-3">
      {alert(q.error)}
      {alert(save.error)}
      <p className="text-sm text-muted-foreground">
        Los contratos tienen vigencia propia y pueden empezar en el futuro. Su
        vencimiento no cambia la baja del legajo.
      </p>
      {q.data?.map((c) => (
        <div
          key={c.id}
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm"
        >
          <div>
            <strong>{c.data.kind}</strong>
            <p>
              {formatDisplayDate(c.data.startsOn)} →{" "}
              {c.data.endsOn
                ? formatDisplayDate(c.data.endsOn)
                : "Sin vencimiento"}{" "}
              · {c.active ? "Activo en el registro" : "Desactivado"}
            </p>
            <p>{c.data.position}</p>
          </div>
          {can && c.active && (
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setEditing(c);
                  setShow(true);
                }}
              >
                Editar contrato
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || save.isPending}
                onClick={() => {
                  if (
                    window.confirm(
                      "¿Desactivar este contrato? Se conserva su historial y no se da de baja al colaborador.",
                    )
                  )
                    save.mutate({
                      method: "PUT",
                      path: `/employees/${id}/contracts/${c.id}/retire`,
                      body: { expectedVersion: c.version },
                    });
                }}
              >
                Desactivar
              </Button>
            </div>
          )}
        </div>
      ))}
      {!q.isPending && !q.data?.length && (
        <Empty>No hay contratos registrados.</Empty>
      )}
      {can && (
        <Button
          className="justify-self-start"
          variant="outline"
          onClick={() => {
            setEditing(null);
            setShow(!show);
          }}
        >
          Nuevo contrato
        </Button>
      )}
      {can && show && (
        <form
          key={editing?.id ?? "new"}
          className="grid gap-3 rounded-md border p-3 sm:grid-cols-2"
          onSubmit={async (e) => {
            const f = formValues(e);
            if (busy || save.isPending) return;
            try {
              await save.mutateAsync({
                path: `/employees/${id}/contracts${editing ? "/" + editing.id : ""}`,
                method: editing ? "PUT" : "POST",
                body: {
                  kind: str(f, "kind"),
                  startsOn: str(f, "startsOn"),
                  endsOn: str(f, "endsOn") || null,
                  position: str(f, "position"),
                  expectedVersion: editing?.version,
                },
              });
              setShow(false);
              setEditing(null);
            } catch {}
          }}
        >
          <label className="grid gap-1 text-sm">
            Tipo de contrato
            <select
              name="kind"
              className={style}
              defaultValue={editing?.data.kind ?? "Plazo fijo"}
            >
              {["Permanente", "Plazo fijo", "Extra", "Pasantía", "Otra"].map(
                (k) => (
                  <option key={k}>{k}</option>
                ),
              )}
            </select>
          </label>
          <Field
            name="position"
            label="Puesto"
            value={editing?.data.position}
          />
          <Field
            name="startsOn"
            label="Inicio del contrato"
            type="date"
            required
            value={editing?.data.startsOn}
          />
          <Field
            name="endsOn"
            label="Fin del contrato (opcional)"
            type="date"
            value={editing?.data.endsOn ?? ""}
          />
          <div className="flex gap-2">
            <Button disabled={busy || save.isPending}>Guardar contrato</Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setShow(false)}
            >
              Cancelar
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

export function HrAttendance({ busy }: { busy: boolean }) {
  const { user, hasPermission } = useAuth(),
    canWrite = hasPermission(HR_ACCESS.attendanceWrite),
    canApprove = hasPermission(HR_ACCESS.attendanceApprove),
    canSetup =
      hasPermission(HR_ACCESS.configure) && hasPermission(HR_ACCESS.global);
  const [date, setDate] = useState(getArgentinaToday);
  const [linkingCodes, setLinkingCodes] = useState(false);
  const q = useRead<Daily>("/dashboard?date=" + date, true, true),
    sources = useRead<Source[]>("/clock-sources", canSetup || canWrite),
    save = useSave();
  const [source, setSource] = useState(""),
    [secret, setSecret] = useState<string | null>(null),
    [text, setText] = useState(""),
    [records, setRecords] = useState<ClockRecord[] | null>(null),
    [preview, setPreview] = useState<any>(null),
    [localError, setLocalError] = useState<string | null>(null),
    [importResult, setImportResult] = useState<string | null>(null);
  const identities = useRead<Array<{ code: string; employeeId: string }>>(
    "/clock-sources/" + source + "/identities",
    canSetup && !!source,
  );
  const people = q.data?.people ?? [];
  const disabled = busy || save.isPending || q.isError || sources.isError || linkingCodes;
  const name = (id: string) =>
    people.find((e) => e.id === id)?.name ?? "Colaborador";
  const clearImport = () => {
    setRecords(null);
    setPreview(null);
    setLocalError(null);
    setImportResult(null);
  };
  return (
    <div className="grid gap-4">
      {alert(q.error)}
      {alert(save.error)}
      {localError && <p role="alert">{localError}</p>}
      {importResult && (
        <p
          role="status"
          className="rounded-md border border-emerald-500 p-3 text-sm"
        >
          {importResult}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm">
          Día de asistencia
          <input
            className={style}
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value || getArgentinaToday())}
          />
        </label>
        <Button variant="outline" onClick={() => void q.refetch()}>
          Actualizar
        </Button>
        {hasPermission(HR_ACCESS.export) && (
          <Button variant="outline" asChild>
            <a href={"/api/hr/attendance/export?date=" + date}>
              Exportar día CSV
            </a>
          </Button>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        Horarios de Argentina. Los totales son tiempo registrado, sin
        liquidación de sueldos ni cálculo automático de horas extra. Las
        correcciones conservan el original y requieren aprobación de otra
        persona.
      </p>
      <Panel title="Fichadas y tiempo registrado">
        {q.data?.attendance.map((a) => (
          <details key={a.employeeId} className="border-b py-3">
            <summary className="cursor-pointer text-sm">
              <strong>{name(a.employeeId)}</strong> · {hours(a.minutes)} ·{" "}
              {a.present ? "Ingreso abierto" : "Sin presencia confirmada"}
              {a.anomalies.length ? " · Revisar" : ""}
            </summary>
            <div className="mt-2 grid gap-2 text-sm">
              {a.anomalies.map((x) => (
                <p key={x} className="text-amber-700 dark:text-amber-300">
                  {x}
                </p>
              ))}
              {a.punches.map((p) => (
                <p key={p.id}>
                  {formatDisplayDateTime(p.at)} ·{" "}
                  {p.direction === "in" ? "Entrada" : "Salida"} · {p.origin}
                </p>
              ))}
              {!a.punches.length && <Empty>Sin fichadas de este día.</Empty>}
              {a.corrections.map((c) => (
                <div key={c.id} className="rounded-md border p-2">
                  <p>
                    Corrección {c.state}:{" "}
                    {c.at ? formatDisplayDateTime(c.at) : "Anular original"} ·{" "}
                    {c.reason}
                  </p>
                  {canApprove &&
                    c.state === "pendiente" &&
                    c.actorId !== user?.id && (
                      <div className="mt-2 flex gap-2">
                        {["aprobada", "rechazada"].map((state) => (
                          <Button
                            key={state}
                            size="sm"
                            variant="outline"
                            disabled={disabled}
                            onClick={() =>
                              save.mutate({
                                method: "PUT",
                                path: `/employees/${a.employeeId}/attendance/corrections/${c.id}`,
                                body: { state },
                              })
                            }
                          >
                            {state === "aprobada" ? "Aprobar" : "Rechazar"}
                          </Button>
                        ))}
                      </div>
                    )}
                  {canApprove &&
                    c.state === "aprobada" &&
                    c.decidedBy !== user?.id && (
                      <Button
                        className="mt-2"
                        size="sm"
                        variant="outline"
                        disabled={disabled}
                        onClick={() => {
                          const reason = window.prompt(
                            "Motivo de revocación (se conserva todo el historial):",
                          );
                          if (reason)
                            save.mutate({
                              method: "PUT",
                              path: `/employees/${a.employeeId}/attendance/corrections/${c.id}/revoke`,
                              body: { reason },
                            });
                        }}
                      >
                        Revocar aprobación
                      </Button>
                    )}
                </div>
              ))}
              <ClockHistory employeeId={a.employeeId} date={date} />
              {canWrite && (
                <form
                  className="grid gap-2 rounded-md border p-3 sm:grid-cols-2"
                  onSubmit={async (e) => {
                    const f = formValues(e),
                      form = e.currentTarget;
                    if (disabled) return;
                    try {
                      await save.mutateAsync({
                        path: `/employees/${a.employeeId}/attendance/corrections`,
                        body: {
                          targetId: str(f, "targetId") || null,
                          at: str(f, "at") ? str(f, "at") + ":00-03:00" : null,
                          direction: str(f, "at") ? str(f, "direction") : null,
                          reason: str(f, "reason"),
                        },
                      });
                      form.reset();
                    } catch {}
                  }}
                >
                  <label className="grid gap-1">
                    Original (opcional)
                    <select className={style} name="targetId">
                      <option value="">Agregar fichada faltante</option>
                      {a.punches
                        .filter((p) => p.origin === "Fichador")
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {formatDisplayDateTime(p.at)} · {p.direction}
                          </option>
                        ))}
                    </select>
                  </label>
                  <Field
                    name="at"
                    label="Horario corregido (vacío para anular)"
                    type="datetime-local"
                  />
                  <label className="grid gap-1">
                    Movimiento
                    <select name="direction" className={style}>
                      <option value="in">Entrada</option>
                      <option value="out">Salida</option>
                    </select>
                  </label>
                  <Field
                    name="reason"
                    label="Motivo de la corrección"
                    required
                  />
                  <Button disabled={disabled} className="justify-self-start">
                    Solicitar corrección
                  </Button>
                </form>
              )}
            </div>
          </details>
        ))}
      </Panel>
      <AttendanceReport />
      {canWrite && (
        <Panel title="Programar un turno">
          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={async (e) => {
              const f = formValues(e),
                form = e.currentTarget;
              if (disabled) return;
              try {
                await save.mutateAsync({
                  path: `/employees/${str(f, "employeeId")}/shifts`,
                  body: {
                    startsAt: str(f, "startsAt") + ":00-03:00",
                    endsAt: str(f, "endsAt") + ":00-03:00",
                    note: str(f, "note"),
                  },
                });
                form.reset();
              } catch {}
            }}
          >
            <PeopleSelect people={people} />
            <Field name="note" label="Observación del turno" />
            <Field
              name="startsAt"
              label="Entrada prevista"
              type="datetime-local"
              required
            />
            <Field
              name="endsAt"
              label="Salida prevista"
              type="datetime-local"
              required
            />
            <Button className="justify-self-start" disabled={disabled}>
              Guardar turno
            </Button>
          </form>
          {q.data?.shifts.map((s) => (
            <div
              key={s.id}
              className="mt-3 flex flex-wrap justify-between gap-2 border-t pt-2 text-sm"
            >
              <p>
                {name(s.employeeId)} · {formatDisplayDateTime(s.startsAt)} →{" "}
                {formatDisplayDateTime(s.endsAt)}
              </p>
              <Button
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() => {
                  if (
                    window.confirm(
                      "¿Cancelar este turno? Las fichadas se conservan.",
                    )
                  )
                    save.mutate({
                      method: "PUT",
                      path: `/employees/${s.employeeId}/shifts/${s.id}/cancel`,
                      body: {},
                    });
                }}
              >
                Cancelar turno
              </Button>
            </div>
          ))}
        </Panel>
      )}
      {(canSetup || canWrite) && (
        <Panel title="Fichador e importación">
          {alert(sources.error)}
          {canSetup && (
            <Button size="sm" variant="outline" asChild>
              <a href="/api/hr/clock-connector/download">
                Descargar conector para la PC
              </a>
            </Button>
          )}
          <p className="mb-3 text-sm text-muted-foreground">
            El dispositivo sigue conectado a su PC. Importá el archivo exportado
            por su programa o usá el conector local. No se envían huellas ni
            imágenes al PMS.
          </p>
          {canSetup && (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={async (e) => {
                const f = formValues(e);
                if (disabled) return;
                try {
                  const r = await save.mutateAsync({
                    path: "/clock-sources",
                    body: { name: str(f, "name") },
                  });
                  setSource(r.id);
                  setSecret(r.token);
                  clearImport();
                } catch {}
              }}
            >
              <Field name="name" label="Nombre del fichador" required />
              <Button disabled={disabled}>Registrar origen</Button>
            </form>
          )}
          <label className="mt-3 grid gap-1 text-sm">
            Origen
            <select
              className={style}
              aria-label="Origen"
              disabled={linkingCodes}
              value={source}
              onChange={(e) => {
                setSource(e.target.value);
                setSecret(null);
                clearImport();
              }}
            >
              <option value="">Elegí un origen</option>
              {sources.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.active ? "" : " · Desactivado"}
                </option>
              ))}
            </select>
          </label>
          {source && (
            <>
              <p className="mt-2 text-xs">
                Última recepción:{" "}
                {sources.data?.find((s) => s.id === source)?.lastReceivedAt
                  ? formatDisplayDateTime(
                      sources.data.find((s) => s.id === source)!
                        .lastReceivedAt!,
                    )
                  : "Todavía no se recibieron fichadas"}
              </p>
              {canSetup && (
                <div className="my-3 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={disabled}
                    onClick={async () => {
                      if (
                        !window.confirm(
                          "¿Reemplazar la clave del conector? La anterior dejará de funcionar.",
                        )
                      )
                        return;
                      try {
                        const r = await save.mutateAsync({
                          method: "PUT",
                          path: "/clock-sources/" + source,
                          body: { active: true, rotate: true },
                        });
                        setSecret(r.token);
                      } catch {}
                    }}
                  >
                    Generar nueva clave del conector
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={disabled}
                    onClick={() => {
                      if (
                        window.confirm(
                          "¿Desactivar este origen? Se detiene la recepción y se conserva el historial.",
                        )
                      ) {
                        setSecret(null);
                        save.mutate({
                          method: "PUT",
                          path: "/clock-sources/" + source,
                          body: { active: false },
                        });
                      }
                    }}
                  >
                    Desactivar origen
                  </Button>
                </div>
              )}
              {secret && !sources.isError && (
                <div
                  role="status"
                  className="my-3 rounded-md border border-amber-400 p-3 text-sm"
                >
                  <p>
                    Clave del conector: se muestra una sola vez. Guardala en la
                    PC autorizada; no es la clave del respaldo.
                  </p>
                  <code className="block break-all py-2 select-all">
                    {secret}
                  </code>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setSecret(null)}
                  >
                    Ocultar clave
                  </Button>
                </div>
              )}
              {canSetup && (
                <HrClockIdentityImport key={source} sourceId={source} people={people} disabled={busy || save.isPending || q.isError || sources.isError || identities.isError || !sources.data?.some(s => s.id === source && s.active)} onRunningChange={setLinkingCodes} />
              )}
              {canSetup && (
                <form
                  className="grid gap-2 rounded-md border p-3 sm:grid-cols-3"
                  onSubmit={async (e) => {
                    const f = formValues(e);
                    if (disabled) return;
                    try {
                      await save.mutateAsync({
                        method: "PUT",
                        path: `/clock-sources/${source}/identities`,
                        body: {
                          code: str(f, "code"),
                          employeeId: str(f, "employeeId"),
                        },
                      });
                    } catch {}
                  }}
                >
                  <Field
                    name="code"
                    label="Código del colaborador en el fichador"
                    required
                  />
                  <PeopleSelect people={people} />
                  <Button className="self-end" disabled={disabled}>
                    Vincular código
                  </Button>
                </form>
              )}
              {identities.data?.map((i) => (
                <p key={i.code} className="mt-1 text-sm">
                  {i.code} → {name(i.employeeId)}
                </p>
              ))}
            </>
          )}
          {canWrite && source && (
            <form
              className="mt-4 grid gap-3 rounded-md border p-3 sm:grid-cols-3"
              onChange={clearImport}
              onSubmit={async (e) => {
                const f = formValues(e);
                setLocalError(null);
                if (disabled) return;
                try {
                  const parsed = parseClockCsv(text, {
                    delimiter: (str(f, "delimiter") === "tab"
                      ? "\t"
                      : str(f, "delimiter")) as any,
                    code: str(f, "codeColumn"),
                    at: str(f, "atColumn"),
                    direction: str(f, "directionColumn"),
                    inValue: str(f, "inValue"),
                    outValue: str(f, "outValue"),
                    dateFormat: str(f, "dateFormat") as any,
                  });
                  const r = await save.mutateAsync({
                    path: "/attendance/import/preview",
                    body: { sourceId: source, records: parsed },
                  });
                  setRecords(parsed);
                  setPreview(r);
                } catch (error) {
                  setLocalError(errorText(error));
                }
              }}
            >
              <label className="grid gap-1 text-sm sm:col-span-3">
                Archivo de fichadas (CSV o TXT delimitado)
                <input
                  type="file"
                  accept=".csv,.txt,.tsv"
                  onChange={async (e) => {
                    clearImport();
                    const file = e.target.files?.[0];
                    if (file) {
                      if (file.size > 2_000_000) {
                        setLocalError("El archivo supera 2 MB");
                        return;
                      }
                      setText(await file.text());
                    }
                  }}
                />
              </label>
              <label className="grid gap-1 text-sm">
                Separador
                <select name="delimiter" className={style}>
                  <option value=";">Punto y coma</option>
                  <option value=",">Coma</option>
                  <option value="tab">Tabulación</option>
                </select>
              </label>
              <label className="grid gap-1 text-sm">
                Formato de horario
                <select name="dateFormat" className={style}>
                  <option value="ymd">AAAA-MM-DD HH:mm:ss (Argentina)</option>
                  <option value="dmy">DD/MM/AAAA HH:mm:ss (Argentina)</option>
                  <option value="iso">ISO con zona horaria</option>
                </select>
              </label>
              <Field
                name="codeColumn"
                label="Columna de código"
                required
                value="codigo"
              />
              <Field
                name="atColumn"
                label="Columna de fecha y hora"
                required
                value="fecha_hora"
              />
              <Field
                name="directionColumn"
                label="Columna de entrada/salida"
                required
                value="movimiento"
              />
              <Field
                name="inValue"
                label="Valor de entrada"
                required
                value="Entrada"
              />
              <Field
                name="outValue"
                label="Valor de salida"
                required
                value="Salida"
              />
              <Button
                disabled={disabled || !text}
                className="justify-self-start"
              >
                Revisar importación
              </Button>
            </form>
          )}
          {preview && records && (
            <div className="mt-3 grid gap-2 text-sm">
              <p>
                {records.length} fichadas · {preview.duplicates} ya registradas
                o repetidas
              </p>
              <div className="max-h-56 overflow-auto rounded-md border p-2">
                {preview.rows.map((r: any) => (
                  <p key={r.row}>
                    {r.row}. {r.employee} · {r.code} ·{" "}
                    {formatDisplayDateTime(r.at)} ·{" "}
                    {r.direction === "in" ? "Entrada" : "Salida"} ·{" "}
                    {r.duplicate ? "Ya registrada" : "Nueva"}
                  </p>
                ))}
              </div>
              <Button
                disabled={disabled}
                className="justify-self-start"
                onClick={async () => {
                  try {
                    const r = await save.mutateAsync({
                      path: "/attendance/import",
                      body: { sourceId: source, records },
                    });
                    setLocalError(null);
                    setPreview(null);
                    setRecords(null);
                    setText("");
                    setImportResult(
                      `Importación completa: ${r.inserted} nuevas, ${r.duplicates} repetidas.`,
                    );
                  } catch {}
                }}
              >
                Confirmar importación
              </Button>
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}

function AttendanceReport() {
  const { hasPermission } = useAuth();
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const query = range ? "?" + new URLSearchParams(range).toString() : "";
  const report = useRead<{
    from: string;
    to: string;
    records: Array<{
      date: string;
      employeeId: string;
      name: string;
      sector: string;
      minutes: number;
      anomalies: string[];
    }>;
  }>("/attendance/report" + query, !!range);
  const grouped = new Map<
    string,
    {
      name: string;
      minutes: number;
      days: NonNullable<typeof report.data>["records"];
    }
  >();
  for (const row of report.data?.records ?? []) {
    const g = grouped.get(row.employeeId) ?? {
      name: row.name,
      minutes: 0,
      days: [],
    };
    g.minutes += row.minutes;
    g.days.push(row);
    grouped.set(row.employeeId, g);
  }
  return (
    <Panel title="Totales y detalle por día">
      <form
        className="mb-3 flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          const f = formValues(e);
          setRange({ from: str(f, "from"), to: str(f, "to") });
        }}
      >
        <Field
          name="from"
          label="Desde"
          type="date"
          value={getArgentinaToday()}
          required
        />
        <Field
          name="to"
          label="Hasta"
          type="date"
          value={getArgentinaToday()}
          required
        />
        <Button>Consultar período</Button>
        {range && hasPermission(HR_ACCESS.export) && (
          <Button variant="outline" asChild>
            <a href={"/api/hr/attendance/report/export" + query}>
              Exportar período CSV
            </a>
          </Button>
        )}
      </form>
      <p className="text-xs text-muted-foreground">
        Hasta 31 días por consulta. El tiempo registrado puede incluir
        intervalos a revisar; no es una liquidación de haberes.
      </p>
      {alert(report.error)}
      {range && report.isPending && <p role="status">Calculando período…</p>}
      {[...grouped].map(([id, g]) => (
        <details key={id} className="mt-3 rounded-md border p-3 text-sm">
          <summary className="cursor-pointer font-medium">
            {g.name} · {hours(g.minutes)}
          </summary>
          {g.days.map((row) => (
            <p key={row.date} className="mt-2">
              {formatDisplayDate(row.date)} · {hours(row.minutes)}
              {row.anomalies.length
                ? " · Revisar: " + row.anomalies.join(" · ")
                : ""}
            </p>
          ))}
        </details>
      ))}
    </Panel>
  );
}

function ClockHistory({
  employeeId,
  date,
}: {
  employeeId: string;
  date: string;
}) {
  const [show, setShow] = useState(false);
  const q = useRead<{
    originals: Array<{
      id: string;
      at: string;
      direction: string;
      source: string;
    }>;
    corrections: Array<{
      id: string;
      at: string | null;
      direction: string | null;
      state: string;
      reason: string;
    }>;
  }>(`/employees/${employeeId}/attendance/history?date=${date}`, show);
  return (
    <div className="grid gap-2">
      <Button
        size="sm"
        variant="outline"
        className="justify-self-start"
        onClick={() => setShow(!show)}
      >
        {show
          ? "Ocultar originales y correcciones"
          : "Ver originales y correcciones"}
      </Button>
      {show && (
        <>
          {alert(q.error)}
          {q.data?.originals.map((p) => (
            <p key={p.id}>
              Original: {formatDisplayDateTime(p.at)} ·{" "}
              {p.direction === "in" ? "Entrada" : "Salida"} · {p.source}
            </p>
          ))}
          {q.data?.corrections.map((c) => (
            <p key={c.id}>
              Corrección {c.state}:{" "}
              {c.at ? formatDisplayDateTime(c.at) : "Anular original"} ·{" "}
              {c.reason}
            </p>
          ))}
        </>
      )}
    </div>
  );
}
