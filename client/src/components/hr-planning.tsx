import { useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/App";
import { apiRequest } from "@/lib/queryClient";
import { getArgentinaToday } from "@/lib/date-utils";
import { formatDisplayDate } from "@shared/date-display";
import {
  calendarDays,
  parseMoney,
  vacationDays,
  type CompensationInput,
  type ScaleInput,
  type ScaleLevel,
  type VacationMeta,
} from "@shared/hr-planning";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const base = "/api/hr";
const control =
  "min-w-0 rounded-md border border-input bg-background px-2 py-1.5 text-sm";
const field = "grid min-w-0 gap-1 text-sm";
const tableClass =
  "w-full min-w-[48rem] text-left text-sm [&_th]:p-2 [&_td]:p-2 [&_tr]:border-b";
const currency = (value: string | null | undefined) =>
  value === null || value === undefined
    ? "—"
    : Number(value).toLocaleString("es-AR", {
        style: "currency",
        currency: "ARS",
      });
const errorText = (e: unknown) => {
  const message =
    e instanceof Error ? e.message : "No se pudo completar la operación";
  try {
    return JSON.parse(message.slice(message.indexOf("{"))).message || message;
  } catch {
    return message;
  }
};
const text = (data: FormData, key: string) =>
  String(data.get(key) ?? "").trim();
const number = (data: FormData, key: string) => Number(text(data, key) || 0);
const formSubmit =
  (run: (data: FormData) => void) => (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    run(new FormData(event.currentTarget));
  };
function Alert({ error }: { error: unknown }) {
  return error ? (
    <p
      role="alert"
      className="rounded-md border border-destructive p-2 text-sm"
    >
      {errorText(error)}
    </p>
  ) : null;
}
function useRead<T>(path: string, enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["hr", "planning", user?.id, path],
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
    mutationFn: async (request: {
      method: "POST" | "PUT";
      path: string;
      body: unknown;
    }) => apiRequest(request.method, base + request.path, request.body),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["hr"] });
    },
    onError: async () => {
      await client.invalidateQueries({ queryKey: ["hr"] });
    },
  });
}
type Booking = {
  id: string;
  state: string;
  kind: "solicitud" | "anotacion";
  startOn: string;
  endOn: string;
  description: string;
  vacation?: VacationMeta;
};
type Person = {
  id: string;
  fileNumber: string;
  name: string;
  sector: string;
  hiredOn: string | null;
  endedOn: string | null;
  account: {
    period: number;
    assignedDays: number;
    carriedDays: number;
    openingUsedDays: number;
    version: number;
  } | null;
  totals: {
    assigned: number;
    carried: number;
    taken: number;
    planned: number;
    requested: number;
    available: number;
  } | null;
  bookings: Booking[];
};
type Rights = {
  edit: boolean;
  approve: boolean;
  confidential: boolean;
  global: boolean;
  busy: boolean;
};
const states: Record<string, string> = {
  pendiente: "Pendiente de aprobación",
  registrada: "Registrada",
  aprobada: "Aprobada",
  cerrada: "Cerrada",
  rechazada: "Rechazada",
  anulada: "Anulada",
};

function InitialAccount({
  person,
  period,
  busy,
}: {
  person: Person;
  period: number;
  busy: boolean;
}) {
  const write = useWrite();
  const [old, setOld] = useState(person.account);
  return (
    <form
      key={person.id + ":" + period + ":" + old?.version}
      className="grid gap-3 rounded-md border p-3 sm:grid-cols-2"
      onSubmit={formSubmit((data) =>
        write.mutate({
          method: "PUT",
          path: "/employees/" + person.id + "/vacation-account",
          body: {
            period,
            assignedDays: number(data, "assigned"),
            carriedDays: number(data, "carried"),
            openingUsedDays: number(data, "used"),
            reason: text(data, "reason"),
            expectedVersion: old?.version,
          },
        }),
      )}
    >
      <h3 className="font-semibold sm:col-span-2">
        {old ? "Ajustar saldo del período" : "Saldo inicial del período"}{" "}
        {period}
      </h3>
      {person.account?.version !== old?.version && (
        <div role="status" className="sm:col-span-2">
          <p>
            El saldo fue actualizado por otra operación. Tus datos permanecen en
            el formulario.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setOld(person.account)}
          >
            Cargar el saldo actualizado
          </Button>
        </div>
      )}
      <label className={field}>
        Días asignados
        <Input
          name="assigned"
          type="number"
          min="0"
          max="366"
          defaultValue={old?.assignedDays ?? ""}
          required
        />
      </label>
      <label className={field}>
        Días trasladados de períodos anteriores
        <Input
          name="carried"
          type="number"
          min="0"
          max="366"
          defaultValue={old?.carriedDays ?? 0}
        />
      </label>
      <label className={field}>
        Tomados antes de esta carga
        <Input
          name="used"
          type="number"
          min="0"
          max="366"
          defaultValue={old?.openingUsedDays ?? 0}
        />
      </label>
      <label className={field}>
        Motivo
        <Input
          name="reason"
          defaultValue={old ? "" : "Saldo inicial del período " + period}
          required
        />
      </label>
      <p className="text-sm text-muted-foreground sm:col-span-2">
        Los días asignados se cargan según el registro de RRHH. Las ausencias
        vinculadas se descuentan por separado.
      </p>
      <Alert error={write.error} />
      <Button type="submit" disabled={busy || write.isPending}>
        Guardar saldo
      </Button>
    </form>
  );
}

function Absence({
  person,
  period,
  busy,
  linked,
  done,
}: {
  person: Person;
  period: number;
  busy: boolean;
  linked?: Booking;
  done: () => void;
}) {
  const write = useWrite();
  const [start, setStart] = useState(linked?.startOn ?? ""),
    [end, setEnd] = useState(linked?.endOn ?? "");
  const [before, setBefore] = useState(0),
    [after, setAfter] = useState(0);
  const pending = useRef<{ key: string; id: string } | null>(null);
  const span = start && end && end >= start ? calendarDays(start, end) : null;
  const charged =
    span === null
      ? null
      : vacationDays(start, end, { restBefore: before, restAfter: after });
  return (
    <form
      className="grid gap-3 rounded-md border p-3 sm:grid-cols-2"
      onSubmit={formSubmit((data) => {
        const body = {
          employeeId: person.id,
          noteId: linked?.id,
          period,
          startOn: start,
          endOn: end,
          restBefore: before,
          restAfter: after,
          description: text(data, "description"),
          kind: linked?.kind ?? text(data, "kind"),
        };
        if (!pending.current)
          pending.current = { key: "absence", id: crypto.randomUUID() };
        write.mutate(
          {
            method: "POST",
            path: "/vacations/notes",
            body: { ...body, requestId: pending.current.id },
          },
          { onSuccess: done },
        );
      })}
    >
      <h3 className="font-semibold sm:col-span-2">
        {linked
          ? "Vincular la novedad existente"
          : "Registrar ausencia por vacaciones"}{" "}
        · período {period}
      </h3>
      <label className={field}>
        Ausente desde
        <Input
          type="date"
          value={start}
          onChange={(e) => setStart(e.target.value)}
          required
        />
      </label>
      <label className={field}>
        Ausente hasta, inclusive
        <Input
          type="date"
          value={end}
          onChange={(e) => setEnd(e.target.value)}
          required
        />
      </label>
      <label className={field}>
        Francos anexos al inicio
        <Input
          type="number"
          min="0"
          max="366"
          value={before}
          onChange={(e) => setBefore(Number(e.target.value))}
        />
      </label>
      <label className={field}>
        Francos anexos al final
        <Input
          type="number"
          min="0"
          max="366"
          value={after}
          onChange={(e) => setAfter(Number(e.target.value))}
        />
      </label>
      <p
        role="status"
        className="rounded-md bg-muted p-2 text-sm sm:col-span-2"
      >
        {span === null
          ? "Elegí las fechas de ausencia."
          : span +
            " días de ausencia · " +
            charged +
            " días de vacaciones a descontar · " +
            (before + after) +
            " francos anexos."}
      </p>
      <p className="text-sm text-muted-foreground sm:col-span-2">
        Las vacaciones se cuentan de corrido. Sólo se excluyen los francos que
        RRHH agrega en los extremos; no se eliminan automáticamente los
        descansos semanales.
      </p>
      {!linked && (
        <label className={field}>
          Registro
          <select className={control} name="kind" defaultValue="anotacion">
            <option value="anotacion">
              Vacaciones acordadas / registradas
            </option>
            <option value="solicitud">Solicitud pendiente de aprobación</option>
          </select>
        </label>
      )}
      <label className={field + " sm:col-span-2"}>
        Observaciones
        <textarea
          className={control}
          name="description"
          defaultValue={
            linked?.description ?? "Vacaciones del período " + period
          }
          required
          maxLength={2000}
        />
      </label>
      <Alert error={write.error} />
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          disabled={
            busy ||
            write.isPending ||
            !person.account ||
            charged === null ||
            charged < 1
          }
        >
          Guardar ausencia
        </Button>
        <Button type="button" variant="outline" onClick={done}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}

function BookingRow({
  person,
  booking,
  rights,
  link,
}: {
  person: Person;
  booking: Booking;
  rights: Rights;
  link: () => void;
}) {
  const write = useWrite(),
    [reason, setReason] = useState("");
  const change = (state: string) =>
    write.mutate({
      method: "PUT",
      path: "/employees/" + person.id + "/notes/" + booking.id + "/state",
      body: { state, reason: reason || null },
    });
  return (
    <article className="grid gap-2 rounded-md border p-3 text-sm">
      <p className="font-medium">
        {formatDisplayDate(booking.startOn)} —{" "}
        {booking.endOn ? formatDisplayDate(booking.endOn) : "Sin fecha final"} ·{" "}
        {states[booking.state] ?? booking.state}
      </p>
      {booking.vacation ? (
        <p>
          {vacationDays(booking.startOn, booking.endOn, booking.vacation)} días
          de vacaciones ·{" "}
          {booking.vacation.restBefore + booking.vacation.restAfter} francos
          anexos · período {booking.vacation.period}
        </p>
      ) : (
        <p>Esta novedad todavía no tiene saldo de vacaciones vinculado.</p>
      )}
      <p className="whitespace-pre-wrap">{booking.description}</p>
      {!booking.vacation && rights.edit && rights.approve && person.account && (
        <Button
          size="sm"
          variant="outline"
          onClick={link}
          disabled={rights.busy}
        >
          Vincular al período
        </Button>
      )}
      {booking.vacation && rights.approve && booking.state === "pendiente" && (
        <Button
          size="sm"
          onClick={() => change("aprobada")}
          disabled={rights.busy || write.isPending}
        >
          Aprobar solicitud
        </Button>
      )}
      {booking.vacation &&
        rights.edit &&
        rights.approve &&
        ["pendiente", "registrada", "aprobada", "cerrada"].includes(
          booking.state,
        ) && (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              change("anulada");
            }}
          >
            <label className={field}>
              Motivo de anulación
              <Input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
                maxLength={500}
              />
            </label>
            <Button
              type="submit"
              variant="outline"
              size="sm"
              disabled={rights.busy || write.isPending}
            >
              Anular y liberar días
            </Button>
          </form>
        )}
      <Alert error={write.error} />
    </article>
  );
}

function PlanningImport({ busy }: { busy: boolean }) {
  const [payload, setPayload] = useState<unknown>(null),
    [localError, setLocalError] = useState<unknown>(null);
  const [preview, setPreview] = useState<any>(null),
    [done, setDone] = useState(false);
  const write = useWrite();
  async function run(commit: boolean) {
    setDone(false);
    write.mutate(
      {
        method: "POST",
        path: "/planning-import/" + (commit ? "commit" : "preview"),
        body: payload,
      },
      {
        onSuccess: async (response) => {
          const result = await response.json();
          setPreview(result);
          if (commit) setDone(true);
        },
      },
    );
  }
  return (
    <details className="rounded-md border p-3 text-sm">
      <summary className="cursor-pointer font-medium">
        Importar datos de planilla
      </summary>
      <p className="my-2">
        Seleccioná el archivo de carga preparado para RRHH. Primero revisá el
        resumen. Los legajos y saldos existentes se conservan; repetir la carga
        no duplica los períodos.
      </p>
      <Input
        aria-label="Archivo de carga de RRHH"
        type="file"
        accept=".json,application/json"
        disabled={write.isPending}
        onChange={async (e) => {
          setPayload(null);
          setPreview(null);
          setDone(false);
          setLocalError(null);
          const file = e.target.files?.[0];
          if (!file) return;
          try {
            if (file.size > 2000000)
              throw new Error("El archivo de carga supera 2 MB");
            setPayload(JSON.parse(await file.text()));
          } catch (error) {
            setLocalError(error);
          }
        }}
      />
      <div className="my-2 flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={!payload || write.isPending}
          onClick={() => run(false)}
        >
          Revisar importación
        </Button>
        {preview && !done && (
          <Button
            size="sm"
            disabled={busy || write.isPending}
            onClick={() => run(true)}
          >
            Confirmar importación
          </Button>
        )}
      </div>
      {preview && (
        <div role="status">
          <p>
            {done ? "Carga completada" : "Vista previa"}:{" "}
            {preview.employeesCreated} legajos nuevos ·{" "}
            {preview.employeesMatched} existentes · {preview.accountsCreated}{" "}
            saldos nuevos · {preview.bookingsCreated} ausencias nuevas ·{" "}
            {preview.scaleCreated ? "escala nueva" : "sin nueva escala"}.
          </p>
          <details className="my-2">
            <summary className="cursor-pointer font-medium">
              Revisar personas, días y ausencias
            </summary>
            <div className="max-h-96 overflow-auto">
              {preview.people?.map((p: any) => (
                <div key={p.fileNumber} className="border-b py-2">
                  <p>
                    Legajo {p.fileNumber} · {p.sourceName} · {p.sector} ·{" "}
                    {p.assignedDays} días asignados
                  </p>
                  {p.existingName && <p>Legajo actual: {p.existingName}</p>}
                  {p.bookings.map((b: any, i: number) => (
                    <p key={i}>
                      {formatDisplayDate(b.startOn)} —{" "}
                      {formatDisplayDate(b.endOn)} · {b.days} días de vacaciones
                      · {b.rests} francos anexos
                    </p>
                  ))}
                </div>
              ))}
            </div>
          </details>
          {preview.warnings?.map((warning: string, index: number) => (
            <p key={index} className="mt-1">
              {warning}
            </p>
          ))}
        </div>
      )}
      <Alert error={localError || write.error} />
    </details>
  );
}

export function HrVacations({
  rights,
  employeeId,
}: {
  rights: Rights;
  employeeId?: string;
}) {
  const [period, setPeriod] = useState(Number(getArgentinaToday().slice(0, 4))),
    [search, setSearch] = useState(""),
    [selected, setSelected] = useState("");
  const detail = useRef<HTMLElement>(null);
  const [composer, setComposer] = useState<{
    employeeId: string;
    note?: Booking;
  } | null>(null);
  const query = useRead<Person[]>(
    "/vacations?period=" +
      period +
      (employeeId ? "&employeeId=" + employeeId : ""),
  );
  const people = query.data ?? [],
    person =
      people.find((p) => p.id === selected) ??
      (employeeId ? people[0] : undefined);
  return (
    <section className="grid min-w-0 gap-3">
      <h2 className="text-xl font-semibold">Vacaciones</h2>
      <p className="text-sm text-muted-foreground">
        El saldo pertenece a un período, aunque la ausencia ocurra al año
        siguiente. Las solicitudes pendientes no consumen días disponibles.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <label className={field}>
          Período
          <Input
            type="number"
            min="1900"
            max="2200"
            value={period}
            onChange={(e) => {
              setComposer(null);
              setPeriod(Number(e.target.value));
            }}
          />
        </label>
        {!employeeId && (
          <label className={field}>
            Buscar nombre, legajo o sector
            <Input value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
        )}
      </div>
      {rights.edit && rights.global && !employeeId && (
        <PlanningImport busy={rights.busy} />
      )}
      <Alert error={query.error} />
      {query.isPending && <p role="status">Cargando vacaciones…</p>}
      {!query.isPending && !people.length && !query.error && (
        <p>No hay colaboradores en el alcance de tu usuario.</p>
      )}
      <div className="max-h-[32rem] min-w-0 overflow-auto">
        <table className={tableClass}>
          <thead>
            <tr>
              {[
                "Colaborador",
                "Sector",
                "Asignados",
                "Trasladados",
                "Tomados",
                "Programados",
                "Solicitados",
                "Disponibles",
                "",
              ].map((h, i) => (
                <th key={i}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {people
              .filter((p) =>
                (p.name + p.fileNumber + p.sector)
                  .toLocaleLowerCase("es-AR")
                  .includes(search.toLocaleLowerCase("es-AR")),
              )
              .map((p) => (
                <tr key={p.id}>
                  <td>
                    {p.name}
                    <span className="block text-xs text-muted-foreground">
                      Legajo {p.fileNumber}
                    </span>
                  </td>
                  <td>{p.sector}</td>
                  {[
                    "assigned",
                    "carried",
                    "taken",
                    "planned",
                    "requested",
                    "available",
                  ].map((key) => (
                    <td key={key}>
                      {p.totals
                        ? p.totals[key as keyof NonNullable<Person["totals"]>]
                        : "Sin saldo"}
                    </td>
                  ))}
                  <td>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setSelected(p.id);
                        setComposer(null);
                        requestAnimationFrame(() =>
                          detail.current?.scrollIntoView({
                            behavior: "smooth",
                            block: "start",
                          }),
                        );
                      }}
                    >
                      Ver / cargar
                    </Button>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {person && (
        <section
          ref={detail}
          className="grid scroll-mt-6 gap-3 rounded-lg border p-3"
        >
          <h3 className="font-semibold">
            {person.name} · legajo {person.fileNumber}
          </h3>
          {person.totals && person.totals.available < 0 && (
            <p
              role="status"
              className="rounded bg-amber-50 p-2 text-sm text-amber-950"
            >
              Hay más días registrados que asignados. RRHH puede revisar el
              saldo o los períodos; el registro se conserva.
            </p>
          )}
          {rights.edit && (
            <details open={!person.account}>
              <summary className="cursor-pointer text-sm font-medium">
                Saldo y ajustes del período
              </summary>
              <InitialAccount
                key={person.id + "-" + period}
                person={person}
                period={period}
                busy={rights.busy}
              />
            </details>
          )}
          {rights.edit && person.account && !person.endedOn && (
            <Button
              size="sm"
              className="justify-self-start"
              disabled={rights.busy}
              onClick={() => setComposer({ employeeId: person.id })}
            >
              Registrar ausencia
            </Button>
          )}
          {composer?.employeeId === person.id && (
            <Absence
              key={person.id + ":" + period + ":" + composer.note?.id}
              person={person}
              period={period}
              busy={rights.busy}
              linked={composer.note}
              done={() => setComposer(null)}
            />
          )}
          {person.bookings.map((booking) => (
            <BookingRow
              key={booking.id}
              person={person}
              booking={booking}
              rights={rights}
              link={() => setComposer({ employeeId: person.id, note: booking })}
            />
          ))}
          {!person.bookings.length && (
            <p className="text-sm text-muted-foreground">
              Sin ausencias visibles vinculadas a este período.
            </p>
          )}
        </section>
      )}
    </section>
  );
}

type Scale = {
  id: string;
  version: number;
  effective_on: string;
  data: ScaleInput;
};
type CostPerson = {
  id: string;
  name: string;
  fileNumber: string;
  sector: string;
  compensation: (CompensationInput & { version: number }) | null;
  cost: {
    rate: string;
    base: string | null;
    withExtras: string | null;
    estimatedCost: string | null;
  } | null;
};
const scaleFields: Array<[keyof Omit<ScaleLevel, "level">, string]> = [
  ["basic", "Básico"],
  ["service", "Comp. servicio"],
  ["attendance", "Asistencia perfecta"],
  ["food", "Alimentación"],
  ["gross", "Bruto mensual"],
  ["employeeDeductions", "Aportes del trabajador"],
  ["net", "Neto"],
  ["commonHour", "Hora común"],
  ["eventHour", "Hora evento"],
];
function ScaleEditor({
  scale: sourceScale,
  busy,
  done,
}: {
  scale?: Scale;
  busy: boolean;
  done: () => void;
}) {
  const scale = useRef(sourceScale).current;
  const write = useWrite(),
    [localError, setLocalError] = useState<unknown>(null);
  return (
    <form
      className="grid min-w-0 gap-3 rounded-md border p-3"
      onSubmit={formSubmit((data) => {
        try {
          setLocalError(null);
          const levels = (
            scale?.data.levels.map((row) => row.level) ?? [1, 2, 3, 4, 5, 6, 7]
          ).map((level) => ({
            level,
            ...Object.fromEntries(
              scaleFields.map(([key]) => [
                key,
                parseMoney(
                  key === "employeeDeductions"
                    ? text(data, "level-" + level + "-" + key).replace(
                        /^[-−]/,
                        "",
                      )
                    : text(data, "level-" + level + "-" + key),
                ),
              ]),
            ),
          }));
          const effectiveOn = text(data, "effective");
          write.mutate(
            {
              method: "POST",
              path: "/pay-scales",
              body: {
                effectiveOn,
                name: text(data, "name"),
                notes: text(data, "notes"),
                levels,
                expectedVersion:
                  effectiveOn === scale?.effective_on
                    ? scale.version
                    : undefined,
              },
            },
            { onSuccess: done },
          );
        } catch (e) {
          setLocalError(e);
        }
      })}
    >
      <h3 className="font-semibold">Guardar escala con vigencia</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={field}>
          Vigente desde
          <Input
            name="effective"
            type="date"
            defaultValue={getArgentinaToday()}
            required
          />
        </label>
        <label className={field}>
          Nombre
          <Input
            name="name"
            defaultValue={scale?.data.name ?? ""}
            required
            maxLength={120}
          />
        </label>
      </div>
      <p className="text-sm text-muted-foreground">
        Una nueva vigencia conserva las anteriores. Los importes por hora se
        cargan como figuran en la escala; no se deducen del mensual.
      </p>
      <div className="max-h-[32rem] min-w-0 overflow-auto">
        <table className={tableClass}>
          <thead>
            <tr>
              <th>Nivel</th>
              {scaleFields.map(([key, label]) => (
                <th key={key}>{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(
              scale?.data.levels.map((row) => row.level) ?? [
                1, 2, 3, 4, 5, 6, 7,
              ]
            ).map((level) => (
              <tr key={level}>
                <td>{level}</td>
                {scaleFields.map(([key, label]) => (
                  <td key={key}>
                    <input
                      aria-label={"Nivel " + level + " · " + label}
                      className={control + " w-32"}
                      name={"level-" + level + "-" + key}
                      required
                      inputMode="decimal"
                      defaultValue={
                        scale?.data.levels.find((row) => row.level === level)?.[
                          key
                        ]
                      }
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <label className={field}>
        Notas de la escala
        <textarea
          className={control}
          name="notes"
          defaultValue={scale?.data.notes ?? ""}
          maxLength={3000}
        />
      </label>
      <Alert error={localError || write.error} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || write.isPending}>
          Guardar vigencia
        </Button>
        <Button type="button" variant="outline" onClick={done}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}
function CompensationEditor({
  person,
  asOf,
  busy,
  done,
}: {
  person: CostPerson;
  asOf: string;
  busy: boolean;
  done: () => void;
}) {
  const write = useWrite(),
    [localError, setLocalError] = useState<unknown>(null),
    old = person.compensation;
  return (
    <form
      className="grid gap-3 rounded-md border p-3 sm:grid-cols-2"
      onSubmit={formSubmit((data) => {
        try {
          setLocalError(null);
          const hours = text(data, "hours"),
            charges = text(data, "charges"),
            effectiveOn = text(data, "effective");
          write.mutate(
            {
              method: "PUT",
              path: "/employees/" + person.id + "/compensation",
              body: {
                effectiveOn,
                level: number(data, "level"),
                basis: text(data, "basis"),
                hours: hours ? parseMoney(hours) : null,
                extra: parseMoney(text(data, "extra") || "0"),
                employerCharges: charges ? parseMoney(charges) : null,
                reason: text(data, "reason"),
                expectedVersion:
                  effectiveOn === old?.effectiveOn ? old.version : undefined,
              },
            },
            { onSuccess: done },
          );
        } catch (e) {
          setLocalError(e);
        }
      })}
    >
      <h3 className="font-semibold sm:col-span-2">
        Referencia de {person.name}
      </h3>
      <label className={field}>
        Vigente desde
        <Input type="date" name="effective" defaultValue={asOf} required />
      </label>
      <label className={field}>
        Nivel de escala
        <select
          className={control}
          name="level"
          defaultValue={old?.level ?? ""}
          required
        >
          <option value="">Seleccioná</option>
          {[1, 2, 3, 4, 5, 6, 7].map((n) => (
            <option key={n} value={n}>
              Nivel {n}
            </option>
          ))}
        </select>
      </label>
      <label className={field}>
        Base
        <select
          className={control}
          name="basis"
          defaultValue={old?.basis ?? "monthly"}
        >
          <option value="monthly">Mensual</option>
          <option value="common_hour">Por hora común</option>
          <option value="event_hour">Por hora de evento</option>
        </select>
      </label>
      <label className={field}>
        Horas de referencia, si corresponde
        <Input
          name="hours"
          inputMode="decimal"
          defaultValue={old?.hours ?? ""}
        />
      </label>
      <label className={field}>
        Adicionales personales al importe base
        <Input
          name="extra"
          inputMode="decimal"
          defaultValue={old?.extra ?? "0.00"}
          required
        />
      </label>
      <label className={field}>
        Cargas y otros costos del empleador, importe
        <Input
          name="charges"
          inputMode="decimal"
          defaultValue={old?.employerCharges ?? ""}
          placeholder="Pendiente de completar"
        />
      </label>
      <label className={field + " sm:col-span-2"}>
        Motivo
        <Input
          name="reason"
          defaultValue={old ? "" : "Asignación inicial de escala"}
          required
          maxLength={500}
        />
      </label>
      <p className="text-sm text-muted-foreground sm:col-span-2">
        Los aportes del trabajador no se suman al costo del empleador. Para
        estimar el total, RRHH completa las cargas y demás costos que
        correspondan. Las horas son una referencia de este cálculo.
      </p>
      <Alert error={localError || write.error} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || write.isPending}>
          Guardar referencia
        </Button>
        <Button type="button" variant="outline" onClick={done}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}
export function HrCompensation({
  rights,
  employeeId,
}: {
  rights: Rights;
  employeeId?: string;
}) {
  const [asOf, setAsOf] = useState(getArgentinaToday()),
    [editingScale, setEditingScale] = useState(false),
    [selected, setSelected] = useState<CostPerson | null>(null);
  const scales = useRead<Scale[]>("/pay-scales");
  const costs = useRead<{
    asOf: string;
    scale: Scale | null;
    employees: CostPerson[];
  }>(
    "/compensation?asOf=" +
      asOf +
      (employeeId ? "&employeeId=" + employeeId : ""),
  );
  const scale =
    costs.data?.scale ?? scales.data?.find((s) => s.effective_on <= asOf);
  return (
    <section className="grid min-w-0 gap-3">
      <h2 className="text-xl font-semibold">Escalas y costos</h2>
      <label className={field + " max-w-xs"}>
        Consultar valores vigentes al
        <Input
          type="date"
          value={asOf}
          required
          onChange={(e) => {
            if (e.target.value) {
              setAsOf(e.target.value);
              setSelected(null);
            }
          }}
        />
      </label>
      <Alert error={scales.error || costs.error} />
      {rights.edit && rights.global && !employeeId && (
        <Button
          className="justify-self-start"
          size="sm"
          disabled={rights.busy}
          onClick={() => setEditingScale(true)}
        >
          Nueva vigencia de escala
        </Button>
      )}
      {editingScale && (
        <ScaleEditor
          scale={scale ?? undefined}
          busy={rights.busy}
          done={() => setEditingScale(false)}
        />
      )}
      {scale ? (
        <details className="min-w-0 rounded-md border p-3" open={!employeeId}>
          <summary className="cursor-pointer font-semibold">
            {scale.data.name} · desde {formatDisplayDate(scale.effective_on)}
          </summary>
          <div className="mt-3 min-w-0 overflow-x-auto">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>Nivel</th>
                  {scaleFields.map(([key, label]) => (
                    <th key={key}>{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {scale.data.levels.map((level) => (
                  <tr key={level.level}>
                    <td>{level.level}</td>
                    {scaleFields.map(([key]) => (
                      <td key={key} className="whitespace-nowrap">
                        {currency(level[key])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 whitespace-pre-wrap text-sm text-muted-foreground">
            {scale.data.notes}
          </p>
        </details>
      ) : (
        <p>No hay una escala cargada para esa fecha.</p>
      )}
      <p className="text-sm text-muted-foreground">
        La escala se aplica por nivel y fecha de vigencia. La referencia base se
        muestra separada del costo estimado con cargas. Los importes históricos
        conservan su vigencia original.
      </p>
      <div className="max-h-[32rem] min-w-0 overflow-auto">
        <table className={tableClass}>
          <thead>
            <tr>
              {[
                "Colaborador",
                "Nivel / base",
                "Importe de referencia",
                "Base y adicionales",
                "Costo estimado con cargas",
                "",
              ].map((h, i) => (
                <th key={i}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {costs.data?.employees.map((person) => (
              <tr key={person.id}>
                <td>
                  {person.name}
                  <span className="block text-xs text-muted-foreground">
                    Legajo {person.fileNumber} · {person.sector}
                  </span>
                </td>
                <td>
                  {person.compensation
                    ? "Nivel " +
                      person.compensation.level +
                      " · " +
                      {
                        monthly: "mensual",
                        common_hour: "hora común",
                        event_hour: "hora evento",
                      }[person.compensation.basis]
                    : "Pendiente de asignar nivel"}
                </td>
                <td>{currency(person.cost?.rate)}</td>
                <td>{currency(person.cost?.withExtras)}</td>
                <td>
                  {person.cost?.estimatedCost
                    ? currency(person.cost.estimatedCost)
                    : "Pendiente de completar"}
                </td>
                <td>
                  {rights.edit && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={rights.busy}
                      onClick={() => setSelected(person)}
                    >
                      Asignar / actualizar
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {selected && (
        <CompensationEditor
          key={selected.id + ":" + asOf}
          person={selected}
          asOf={asOf}
          busy={rights.busy}
          done={() => setSelected(null)}
        />
      )}
      {!employeeId && (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">
            Historial de escalas
          </summary>
          {scales.data?.map((s) => (
            <p key={s.id}>
              {formatDisplayDate(s.effective_on)} · {s.data.name}
            </p>
          ))}
        </details>
      )}
    </section>
  );
}
