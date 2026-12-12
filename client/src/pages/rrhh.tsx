import { HrOrganigram } from "@/components/hr-organigram";
import { HrLeaves, HrOvertime, HrTraining } from "@/components/hr-activity";
import type { OrgPerson } from "@shared/hr-organization";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import { useAuth } from "@/App";
import { Button } from "@/components/ui/button";
import { HrVacations, HrCompensation } from "@/components/hr-planning";
import { HrMonthly } from "@/components/hr-monthly";
import { HrAttachments } from "@/components/hr-attachments";
import { HrDashboard, HrAttendance, EmployeeContracts } from "@/components/hr-operations";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { apiRequest, handleSessionExpired } from "@/lib/queryClient";
import { getArgentinaToday, toArgentinaDateStr } from "@/lib/date-utils";
import { formatDisplayDate, formatDisplayDateTime } from "@shared/date-display";
import {
  HR_ACCESS, mayTransitionNote, modalities, noteTypes, sectors, workSchedules,
  type EmployeeInput, type HrNoteState, type HrScope, type NoteInput, type RequirementInput, type SubmissionInput,
} from "@shared/hr";

const base = "/api/hr";
const displayDate = (date?: string | null) => date ? formatDisplayDate(date) : "—";
type Option = { id: string; label: string };
type LinkKind = "usuario" | "housekeeping" | "mantenimiento";
type Directory = { users: Option[]; links: Partial<Record<LinkKind, Option[]>>; currentUserId: string };
type Employee = {
  id: string; version: number; fileNumber: string; sector: EmployeeInput["sector"]; effectiveOn: string; endedOn: string | null;
  data: Omit<EmployeeInput, "fileNumber" | "sector" | "effectiveOn" | "endedOn" | "privateData" | "expectedVersion">;
};
type Requirement = { id: string; active: boolean; data: RequirementInput };
type Detail = Employee & {
  privateData?: EmployeeInput["privateData"];
  notes: Array<{ id: string; data: NoteInput; state: HrNoteState }>;
  documents: Array<Requirement & { applicable: boolean; status: string; history: Array<{ id: string; data: SubmissionInput }> }>;
  history: Array<{ id: string; action: string; subjectId?: string; effectiveOn?: string; createdAt: string; actorName: string; data: Record<string, string | null> }>;
  links: Array<{ kind: LinkKind; targetId: string }>;
};
type Pending = { id: string; employeeId: string; employee: string; task: string; state: string; date: string | null; overdue: boolean };
type Action = { method: "POST" | "PUT"; path: string; body: unknown; after?: (res: Response) => Promise<void> | void };
type Save = (action: Action) => void;
type BackupStatus = { configured: boolean; ready: boolean; running: boolean; lastVerifiedAt: string | null; message: string };

const fieldClass = "grid min-w-0 gap-1 text-sm";
const control = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";
const fieldGroup = "grid gap-3 sm:grid-cols-2";
const tableClass = "w-full min-w-[33rem] text-left text-sm [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2 [&_tr]:border-b";

function errorMessage(error: unknown) {
  if (!(error instanceof Error)) return "No se pudo completar la operación";
  const source = error.message.replace(/^\d+:\s*/, "");
  try { return JSON.parse(source).message ?? "No se pudo completar la operación"; }
  catch { return source; }
}

async function read<T>(path: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(base + path, { signal, cache: "no-store", credentials: "include" });
  if (res.status === 401) handleSessionExpired();
  if (!res.ok) throw new HrReadError(res.status, await res.text());
  return res.json() as Promise<T>;
}

class HrReadError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function useHrQuery<T>(path: string, enabled = true, watchBackup = false) {
  return useQuery({
    queryKey: ["hr", path], queryFn: ({ signal }) => read<T>(path, signal), enabled,
    gcTime: 0, refetchOnWindowFocus: true, staleTime: 0, retry: false,
    refetchInterval: watchBackup ? query => (query.state.data as BackupStatus | undefined)?.running ? 2000 : false : false,
  });
}

const personalFields = {
  dni: "DNI", cuil: "CUIL", bornOn: "Fecha de nacimiento", address: "Domicilio",
  phone: "Teléfono", email: "Correo electrónico", emergencyName: "Contacto de emergencia", emergencyPhone: "Teléfono de emergencia",
  educationLevel:"Nivel de estudios",educationProgram:"Formación o carrera", educationInstitution:"Institución educativa", educationStatus:"Estado de estudios",
  childrenCount:"Cantidad de hijos",childrenDetail:"Detalle de hijos",maritalStatus:"Estado civil",
  healthInsurance:"Obra social",healthInsuranceNumber:"Número de afiliación de obra social",
  unionMembership:"Afiliación sindical",unionName:"Sindicato",unionNumber:"Referencia de afiliación sindical",
  declaredHealth:"Antecedentes de salud declarados",
} satisfies Record<keyof NonNullable<EmployeeInput["privateData"]>, string>;
const employmentFields = {
  employer: "Empresa empleadora", position: "Puesto", category: "Categoría", schedule: "Detalle de horarios", hiringReason: "Motivo de contratación",
} as const;

const personalSections = [
  ["Identificación y contacto", ["dni","cuil","bornOn","address","phone","email","emergencyName","emergencyPhone"]],
  ["Estudios y familia", ["educationLevel","educationProgram","educationInstitution","educationStatus","maritalStatus","childrenCount","childrenDetail"]],
  ["Cobertura, sindicato y salud", ["healthInsurance","healthInsuranceNumber","unionMembership","unionName","unionNumber","declaredHealth"]],
] as const;

type FieldIssue = { field?:string; message?:string };
function fieldIssue(error:unknown):FieldIssue|null {
  if (!(error instanceof Error)) return null;
  try { return JSON.parse(error.message.replace(/^\d+:\s*/, "")); }
  catch { return null; }
}

function TextField({ name, label, value, type = "text", required = false, issue }: {
  name: string; label: string; value?: string | number | null; type?: string; required?: boolean; issue?:string;
}) {
  return <label className={fieldClass}>{label}<Input name={name} type={type} min={type==="number"?0:undefined} defaultValue={value ?? ""} required={required} aria-invalid={!!issue}/>{issue&&<span className="text-xs text-destructive">{issue}</span>}</label>;
}

function SelectField({ name, label, options, value, required = false, onChange, issue }: {
  name: string; label: string; options: readonly (Option | string)[]; value?: string | null; required?: boolean; onChange?: (value: string) => void; issue?:string;
}) {
  return <label className={fieldClass}>{label}
    <select className={control} name={name} defaultValue={value ?? ""} required={required} aria-invalid={!!issue} onChange={event => onChange?.(event.target.value)}>
      <option value="">Seleccioná</option>
      {options.map(item => typeof item === "string" ? <option key={item}>{item}</option> : <option key={item.id} value={item.id}>{item.label}</option>)}
    </select>{issue&&<span className="text-xs text-destructive">{issue}</span>}
  </label>;
}

function submit(callback: (values: FormData, form: HTMLFormElement) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    callback(new FormData(form), form);
  };
}
const value = (form: FormData, key: string) => String(form.get(key) ?? "").trim() || null;

function EmployeeForm({ employee, directory, confidential, save, busy, after, cancel, error }: {
  employee?: Detail; directory?: Directory; confidential: boolean; save: Save; busy: boolean; after: Action["after"]; cancel:()=>void; error?:unknown;
}) {
  const issue = fieldIssue(error);
  const feedback = (name:string) => issue?.field===name ? issue.message : undefined;
  const owners = directory?.users ?? [];
  const owner = employee?.data.responsibleId;
  const options = owner && !owners.some(option => option.id === owner) ? [...owners, { id: owner, label: "Responsable actual" }] : owners;
  return <form className="grid gap-3 rounded-md border p-3" onSubmit={submit(form => {
    if (busy) return;
    const body = Object.fromEntries([
      "fileNumber", "firstName", "lastName", "sector", "employer", "position", "category", "modality",
      "schedule", "workSchedule", "hiringReason", "hiredOn", "endedOn", "responsibleId", "effectiveOn",
    ].map(key => [key, value(form, key)]));
    const privateData = confidential
      ? {...Object.fromEntries(Object.keys(personalFields).map(key => [key, value(form, key)])), childrenCount:value(form,"childrenCount")===null?null:Number(value(form,"childrenCount"))}
      : undefined;
    save({
      method: employee ? "PUT" : "POST", path: "/employees" + (employee ? "/" + employee.id : ""),
      body: { ...body, privateData, expectedVersion: employee?.version }, after,
    });
  })}>
    <div className={fieldGroup}>
      <TextField name="fileNumber" label="Número de legajo" value={employee?.fileNumber} issue={feedback("fileNumber")} required />
      <SelectField name="sector" label="Sector" options={sectors} value={employee?.sector} issue={feedback("sector")} required />
      <TextField name="firstName" label="Nombre" value={employee?.data.firstName} issue={feedback("firstName")} required />
      <TextField name="lastName" label="Apellido" value={employee?.data.lastName} issue={feedback("lastName")} required />
    </div>
    <details open>
      <summary className="cursor-pointer py-2 font-medium">Datos laborales</summary>
      <div className={fieldGroup}>
        {Object.entries(employmentFields).map(([key, label]) => <TextField key={key} name={key} label={label} value={employee?.data[key as keyof typeof employmentFields]} issue={feedback(key)}/>)}
        <SelectField name="workSchedule" label="Tipo de jornada" options={workSchedules} value={employee?.data.workSchedule??"Sin informar"} required issue={feedback("workSchedule")}/>
        <SelectField name="modality" label="Modalidad" options={modalities} value={employee?.data.modality} issue={feedback("modality")}/>
        <SelectField name="responsibleId" label="Responsable" options={options} value={owner} issue={feedback("responsibleId")}/>
        <TextField name="hiredOn" label="Ingreso" value={employee?.data.hiredOn} type="date" issue={feedback("hiredOn")}/>
        <TextField name="endedOn" label="Baja (opcional)" value={employee?.endedOn} type="date" issue={feedback("endedOn")}/>
        <TextField name="effectiveOn" label="Vigencia" value={getArgentinaToday()} type="date" required issue={feedback("effectiveOn")}/>
      </div>
    </details>
    {confidential && <details open={issue?.field?.startsWith("privateData.") || undefined}>
      <summary className="cursor-pointer py-2 font-medium">Datos personales confidenciales</summary>
      {personalSections.map(([section,keys])=><fieldset key={section} className="mb-4 rounded-md border p-3">
        <legend className="px-1 text-sm font-semibold">{section}</legend>
        <div className={fieldGroup}>{keys.map(key=>key==="unionMembership" ?
          <SelectField key={key} name={key} label={personalFields[key]} options={["Sí","No","Sin informar"]} value={employee?.privateData?.[key]??"Sin informar"} issue={feedback("privateData."+key)}/>
          : key==="declaredHealth"||key==="childrenDetail" ? <label key={key} className={fieldClass+" sm:col-span-2"}>{personalFields[key]}
            <textarea className="rounded-md border bg-background p-2" maxLength={key==="declaredHealth"?2000:1000} name={key}
              aria-invalid={!!feedback("privateData."+key)} defaultValue={employee?.privateData?.[key]??""}/>
            {feedback("privateData."+key)&&<span className="text-xs text-destructive">{feedback("privateData."+key)}</span>}
          </label>
          : <TextField key={key} name={key} label={personalFields[key]} value={employee?.privateData?.[key]}
            type={key==="bornOn"?"date":key==="email"?"email":key==="childrenCount"?"number":"text"} issue={feedback("privateData."+key)}/>)}</div>
      </fieldset>)}
    </details>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={busy}>Guardar legajo</Button>
      <Button type="button" variant="outline" onClick={cancel}>Cancelar edición</Button>
    </div>
  </form>;
}

function NoteForm({ person, directory, confidential, save, busy }: {
  person: Detail; directory?: Directory; confidential: boolean; save: Save; busy: boolean;
}) {
  return <details className="rounded-md border p-3">
    <summary className="cursor-pointer font-medium">Registrar novedad</summary>
    <form className="mt-3 grid gap-3" onSubmit={submit((form, element) => {
      const values = Object.fromEntries(["type", "kind", "startOn", "endOn", "reviewOn", "responsibleId", "description"].map(key => [key, value(form, key)]));
      save({ method: "POST", path: "/employees/" + person.id + "/notes",
        body: { ...values, confidential: form.has("confidential") }, after: () => element.reset() });
    })}>
      <div className={fieldGroup}>
        <SelectField name="type" label="Tipo" options={confidential ? noteTypes : noteTypes.filter(type => type !== "Certificado" && type !== "Licencia")} required />
        <SelectField name="kind" label="Registro" options={[{ id: "anotacion", label: "Anotación" }, { id: "solicitud", label: "Solicitud de aprobación" }]} value="anotacion" required />
        <TextField name="startOn" label="Fecha de inicio" type="date" value={getArgentinaToday()} required />
        <TextField name="endOn" label="Fecha de fin" type="date" />
        <TextField name="reviewOn" label="Vencimiento o próxima revisión" type="date" />
        <SelectField name="responsibleId" label="Responsable del seguimiento" options={directory?.users ?? []} value={directory?.currentUserId} required />
      </div>
      <label className={fieldClass}>Descripción<textarea className="min-h-20 rounded-md border bg-background p-2" name="description" maxLength={2000} required /></label>
      {confidential && <label className="flex gap-2 text-sm"><input type="checkbox" name="confidential" /> Novedad confidencial</label>}
      <p className="text-sm text-muted-foreground">Para descontar saldo de vacaciones, registrá el período desde la pestaña Vacaciones o vinculá allí esta novedad.</p>
      <p className="text-sm text-muted-foreground">Usá un registro confidencial para datos médicos, remuneraciones u otras notas reservadas.</p>
      <Button type="submit" disabled={busy} className="justify-self-start">Guardar novedad</Button>
    </form>
  </details>;
}

const stateLabels: Record<HrNoteState, string> = {
  anulada: "Anulada",
  pendiente: "Pendiente", aprobada: "Aprobada", rechazada: "Rechazada", registrada: "Registrada", cerrada: "Cerrada",
};

function Notes({ person, permissions, directory, save, busy }: {
  person: Detail; permissions: { edit: boolean; approve: boolean; confidential: boolean }; directory?: Directory; save: Save; busy: boolean;
}) {
  return <div className="grid gap-3">
    {permissions.edit && !person.endedOn && <NoteForm person={person} directory={directory} confidential={permissions.confidential} save={save} busy={busy} />}
    {!person.notes.length && <p className="text-sm text-muted-foreground">Este legajo todavía no tiene novedades visibles.</p>}
    {person.notes.map(note => {
      const options = (["aprobada", "rechazada", "cerrada", "anulada"] as const).filter(next =>
        (next !== "anulada" || !!note.data.leave) && mayTransitionNote(note.state, next, permissions) && (!person.endedOn || next !== "aprobada"));
      return <details key={note.id} className="rounded-md border p-3">
        <summary className="cursor-pointer text-sm font-medium">{note.data.type} · {stateLabels[note.state]} · {displayDate(note.data.startOn)}{note.data.confidential ? " · Confidencial" : ""}</summary>
        <p className="mt-2 whitespace-pre-wrap break-words text-sm">{note.data.description}</p>
        <p className="text-sm text-muted-foreground">Fin {displayDate(note.data.endOn)} · Revisión {displayDate(note.data.reviewOn)} · Responsable {directory?.users.find(user => user.id === note.data.responsibleId)?.label ?? "Asignado"}</p>
        {options.length > 0 && <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={submit(form => save({
          method: "PUT", path: "/employees/" + person.id + "/notes/" + note.id + "/state",
          body: { state: value(form, "state"), reason: value(form, "reason") },
        }))}>
          <SelectField name="state" label="Nuevo estado" options={options.map(id => ({ id, label: stateLabels[id] }))} required />
          <TextField name="reason" label="Motivo (obligatorio al rechazar o anular)" />
          <Button type="submit" size="sm" disabled={busy}>Actualizar</Button>
        </form>}
      </details>;
    })}
  </div>;
}

function Documents({ person, edit, save, busy }: { person: Detail; edit: boolean; save: Save; busy: boolean }) {
  return <div className="grid gap-3">
    <p className="text-sm text-muted-foreground">Registrá la presentación y el vencimiento. Podés agregar archivos opcionales en esta misma pestaña.</p>
    {!person.documents.length && <p className="text-sm">No hay requisitos visibles para este legajo.</p>}
    {person.documents.map(item => <details key={item.id} open={item.applicable} className="rounded-md border p-3">
      <summary className="cursor-pointer text-sm font-medium">{item.data.name} · {item.applicable ? item.status : "Histórico"}{item.data.confidential ? " · Confidencial" : ""}</summary>
      {item.history.map(row => <p key={row.id} className="mt-2 break-words text-sm">
        Presentado {displayDate(row.data.presentedOn)} · Vence {displayDate(row.data.expiresOn)}{row.data.reference ? " · " + row.data.reference : ""}
      </p>)}
      {edit && item.applicable && !person.endedOn && <form className="mt-3 grid gap-3" onSubmit={submit((form, element) => save({
        method: "POST", path: "/employees/" + person.id + "/submissions/" + item.id,
        body: { presentedOn: value(form, "presentedOn"), expiresOn: value(form, "expiresOn"), reference: value(form, "reference") },
        after: () => element.reset(),
      }))}>
        <div className={fieldGroup}>
          <TextField name="presentedOn" label="Fecha de presentación" type="date" value={getArgentinaToday()} required />
          <TextField name="expiresOn" label="Vencimiento" type="date" />
          <TextField name="reference" label="Referencia administrativa" />
        </div>
        <Button type="submit" size="sm" disabled={busy} className="justify-self-start">Registrar presentación</Button>
      </form>}
    </details>)}
  </div>;
}

const linkLabels: Record<LinkKind, string> = { usuario: "Usuario del PMS", housekeeping: "Personal de Housekeeping", mantenimiento: "Personal de Mantenimiento" };

function Links({ person, directory, edit, save, busy }: {
  person: Detail; directory?: Directory; edit: boolean; save: Save; busy: boolean;
}) {
  return <div className="grid gap-3">
    <p className="text-sm text-muted-foreground">Vincular un registro no concede acceso al PMS ni cambia las asignaciones operativas.</p>
    {(Object.keys(linkLabels) as LinkKind[]).map(kind => {
      const link = person.links.find(item => item.kind === kind);
      const options = directory?.links[kind] ?? [];
      const label = options.find(option => option.id === link?.targetId)?.label ?? (link ? "Registro vinculado" : "Sin vínculo");
      if (!edit) return <p key={kind} className="text-sm">{linkLabels[kind]} · {label}</p>;
      return <form key={kind + (link?.targetId ?? "")} className="flex flex-wrap items-end gap-2" onSubmit={submit(form => save({
        method: "PUT", path: "/employees/" + person.id + "/link", body: { kind, targetId: value(form, "targetId") },
      }))}>
        <SelectField name="targetId" label={linkLabels[kind]} options={person.endedOn ? [] : options} value={person.endedOn ? null : link?.targetId} />
        <Button type="submit" size="sm" disabled={busy || (!!person.endedOn && !link)}>{person.endedOn ? "Quitar vínculo" : "Guardar vínculo"}</Button>
      </form>;
    })}
  </div>;
}

const historyLabels: Record<string,string> = {
  period:"Período",assignedDays:"Días asignados",carriedDays:"Días trasladados",openingUsedDays:"Tomados al iniciar la carga",previousAssignedDays:"Asignados anteriores",previousCarriedDays:"Trasladados anteriores",previousOpeningUsedDays:"Tomados iniciales anteriores",level:"Nivel",previousLevel:"Nivel anterior",extra:"Adicionales",previousExtra:"Adicionales anteriores",employerCharges:"Cargas del empleador",previousEmployerCharges:"Cargas anteriores",hours:"Horas de referencia",previousHours:"Horas anteriores",basis:"Base",previousBasis:"Base anterior",
  ...employmentFields, sector: "Sector", modality: "Modalidad", hiredOn: "Ingreso", endedOn: "Baja",
  responsibleId: "Responsable", from: "Estado anterior", to: "Nuevo estado", state: "Estado", reason: "Motivo",
  kind: "Tipo", targetId: "Registro vinculado", startsOn:"Inicio del contrato", endsOn:"Fin del contrato", previousKind:"Tipo anterior", previousStartsOn:"Inicio anterior", previousEndsOn:"Fin anterior", previousPosition:"Puesto anterior",
};

function History({ person, directory }: { person: Detail; directory?: Directory }) {
  return <ol className="grid gap-2">
    {person.history.map(event => <li key={event.id} className="rounded-md border p-2 text-sm">
      <strong>{event.action}</strong> · {displayDate(event.effectiveOn ?? toArgentinaDateStr(new Date(event.createdAt)))} · {event.actorName}
      {Object.keys(event.data).length > 0 && <details className="mt-1"><summary className="cursor-pointer text-muted-foreground">Ver detalle</summary>
        <dl className="mt-1 grid grid-cols-[auto,1fr] gap-x-3 break-words">
          {Object.entries(event.data).filter(([key]) => !["targetId","supervisorId","previousSupervisorId"].includes(key)).map(([key, entry]) => <div key={key} className="contents">
            <dt>{historyLabels[key] ?? key}</dt><dd>{key === "responsibleId" && entry ? directory?.users.find(user => user.id === entry)?.label ?? "Asignado" : entry ?? "—"}</dd>
          </div>)}
        </dl>
      </details>}
    </li>)}
  </ol>;
}

function Setup({ directory, people, confidential, save, busy }: {
  directory?: Directory; people: Employee[]; confidential: boolean; save: Save; busy: boolean;
}) {
  const requirements = useHrQuery<Requirement[]>("/requirements");
  const scopes = useHrQuery<HrScope[]>("/scopes");
  const audit = useHrQuery<Array<Detail["history"][number]>>("/audit", confidential);
  const [userId, setUserId] = useState("");
  const scope = scopes.data?.find(item => item.userId === userId);
  return <div className="grid gap-4">
    <details open className="rounded-md border p-3">
      <summary className="cursor-pointer font-medium">Requisitos documentales</summary>
      <form className="mt-3 grid gap-3" onSubmit={submit((form, element) => save({
        method: "POST", path: "/requirements",
        body: { name: value(form, "name"), sector: value(form, "sector"), modality: value(form, "modality"), confidential: form.has("confidential") },
        after: () => element.reset(),
      }))}>
        <div className={fieldGroup}>
          <TextField name="name" label="Nombre del requisito" required />
          <SelectField name="sector" label="Sector (opcional)" options={sectors} />
          <SelectField name="modality" label="Modalidad (opcional)" options={modalities} />
        </div>
        {confidential && <label className="flex gap-2 text-sm"><input type="checkbox" name="confidential" /> Requisito confidencial o médico</label>}
        <Button type="submit" size="sm" disabled={busy} className="justify-self-start">Agregar requisito</Button>
      </form>
      {requirements.error && <p role="alert" className="text-destructive">{errorMessage(requirements.error)}</p>}
      <ul className="mt-3 grid gap-2 text-sm">
        {requirements.data?.map(item => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 border-t py-2">
          <span>{item.data.name} · {item.data.sector ?? "Todos los sectores"} · {item.data.modality ?? "Todas las modalidades"}{item.data.confidential ? " · Confidencial" : ""}{item.active ? "" : " · Desactivado"}</span>
          {item.active && <Button size="sm" variant="outline" disabled={busy}
            onClick={() => save({ method: "PUT", path: "/requirements/" + item.id + "/retire", body: {} })}>Desactivar</Button>}
        </li>)}
      </ul>
    </details>
    <details className="rounded-md border p-3">
      <summary className="cursor-pointer font-medium">Alcances por usuario</summary>
      <div className="mt-3 max-w-sm"><SelectField name="userId" label="Usuario del PMS" options={directory?.users ?? []} onChange={setUserId} /></div>
      {scopes.error && <p role="alert" className="text-destructive">{errorMessage(scopes.error)}</p>}
      {userId && scopes.data && <form key={userId} className="mt-3 grid gap-3" onSubmit={submit(form => save({
        method: "PUT", path: "/scopes", body: { userId, sectors: form.getAll("sectors"), employeeIds: form.getAll("employees") },
      }))}>
        <p className="text-sm text-muted-foreground">El alcance complementa los permisos por rol. Un usuario sin alcance ni permiso global no ve legajos.</p>
        <fieldset className="grid gap-2 sm:grid-cols-2"><legend className="text-sm font-medium">Sectores</legend>
          {sectors.map(sector => <label key={sector} className="flex gap-2 text-sm"><input type="checkbox" name="sectors" value={sector} defaultChecked={scope?.sectors.includes(sector)} />{sector}</label>)}
        </fieldset>
        <fieldset className="grid max-h-56 gap-2 overflow-y-auto sm:grid-cols-2"><legend className="text-sm font-medium">Colaboradores individuales</legend>
          {people.map(person => <label key={person.id} className="flex gap-2 text-sm"><input type="checkbox" name="employees" value={person.id} defaultChecked={scope?.employeeIds.includes(person.id)} />
            {person.data.lastName}, {person.data.firstName} · {person.fileNumber}
          </label>)}
        </fieldset>
        <Button size="sm" type="submit" disabled={busy} className="justify-self-start">Guardar alcance</Button>
      </form>}
    </details>
    {confidential && <details className="rounded-md border p-3">
      <summary className="cursor-pointer font-medium">Auditoría reciente</summary>
      {audit.error && <p role="alert" className="text-destructive">{errorMessage(audit.error)}</p>}
      <ul className="mt-3 grid gap-2 text-sm">
        {audit.data?.map(event => <li key={event.id} className="border-t py-2">
          {event.action} · {formatDisplayDateTime(event.createdAt)} · {event.actorName}
        </li>)}
      </ul>
    </details>}
  </div>;
}

function PendingTable({ rows, open }: { rows: Pending[]; open: (id: string) => void }) {
  return rows.length ? <div className="overflow-x-auto"><table className={tableClass}>
    <thead><tr><th>Colaborador</th><th>Novedad o requisito</th><th>Estado</th><th>Revisión</th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.id}><td><button className="text-left font-medium underline" onClick={() => open(row.employeeId)}>{row.employee}</button></td>
      <td>{row.task}</td><td>{row.state}</td><td className={row.overdue ? "font-medium text-destructive" : ""}>{displayDate(row.date)}{row.overdue ? " · Vencido" : ""}</td></tr>)}</tbody>
  </table></div> : <p className="py-3 text-sm text-muted-foreground">No hay pendientes para estos filtros.</p>;
}

export default function HrPage() {
  const { hasPermission, user } = useAuth();
  const [, navigate] = useLocation();
  const search = useSearch();
  const selected = new URLSearchParams(search).get("legajo");
  const [tab, setTab] = useState("dashboard");
  const [detailTab,setDetailTab]=useState("data");
  const [grouped,setGrouped]=useState(false);
  const [orgFilters,setOrgFilters]=useState({query:"",sector:""});
  const [create, setCreate] = useState(false);
  const [draft, setDraft] = useState<Detail | null>(null);
  const [filters, setFilters] = useState("");
  const [pendingFilter, setPendingFilter] = useState("");
  const client = useQueryClient();
  const can = (permission: keyof typeof HR_ACCESS) => hasPermission(HR_ACCESS[permission]);
  const canSetup = can("configure") && can("global");
  const directory = useHrQuery<Directory>("/directory", !!user);
  const backup = useHrQuery<BackupStatus>("/backup-status", !!user, true);
  const people = useHrQuery<Employee[]>("/employees" + filters, !selected && tab === "employees");
  const allPeople = useHrQuery<Employee[]>("/employees", !selected && ((tab === "setup" && canSetup) || tab === "training"));
  const org = useHrQuery<OrgPerson[]>("/organization", !selected && tab === "organization");
  const person = useHrQuery<Detail>("/employees/" + selected, !!selected);
  const pending = useHrQuery<{ notes: Pending[]; documents: Pending[] }>("/pending" + filters, !selected && (tab === "pending" || tab === "dashboard"));
  const mutation = useMutation({
    mutationFn: async (action: Action) => apiRequest(action.method, base + action.path, action.body),
    onSuccess: async (result, action) => {
      await action.after?.(result);
      await client.invalidateQueries({ queryKey: ["hr"] });
    },
  });
  const open = (id: string) => { mutation.reset(); setDraft(null); setDetailTab("data"); setCreate(false); navigate("/rrhh?legajo=" + encodeURIComponent(id)); };
  const busy = mutation.isPending || !backup.data?.ready || backup.isError;
  const save: Save = action => mutation.mutate(action);
  const cancel = () => { mutation.reset(); setDraft(null); setCreate(false); };
  const planningRights = {edit:can("edit"),approve:can("approve"),confidential:can("confidential"),global:can("global"),busy};
  const permissions = { edit: can("edit") && !!directory.data, approve: can("approve"), confidential: can("confidential") };
  const accessDenied = person.error instanceof HrReadError && [401, 403, 404].includes(person.error.status);
  const record = accessDenied ? undefined : person.data;
  const editing = draft?.id === selected ? draft : null;
  const conflict = !!editing && !!record && editing.version !== record.version;
  useEffect(() => { setDraft(null); }, [selected, accessDenied]);
  const status = (error: unknown) => error ? <p role="alert" className="rounded-md border border-destructive p-2 text-sm text-destructive">{errorMessage(error)}</p> : null;
  let content: ReactNode;
  if (selected) {
    content = <>
      <Button variant="outline" onClick={() => { mutation.reset(); setDraft(null); navigate("/rrhh"); }}>{tab==="organization"?"Volver al organigrama":tab==="training"?"Volver a capacitaciones":tab==="overtime"?"Volver a horas extras":"Volver al padrón"}</Button>
      {status(person.error)}
      {person.isPending && <p role="status">Cargando legajo…</p>}
      {record && <section key={record.id} className="grid gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border bg-card p-4">
          <div><h2 className="break-words text-xl font-semibold">{record.data.lastName}, {record.data.firstName}</h2>
            <p className="text-sm text-muted-foreground">Legajo {record.fileNumber} · {record.sector} · {record.data.position || "Puesto sin informar"}</p>
            <p className="mt-1 text-sm">{record.endedOn ? "Baja" : "Activo"} · Jornada {record.data.workSchedule ?? "Sin informar"}</p>
          </div>
          {permissions.edit&&!editing&&<Button onClick={()=>{mutation.reset();setDraft(structuredClone(record));setDetailTab("data");}}>Editar legajo</Button>}
          {!can("edit")&&<p className="text-xs text-muted-foreground">Tu permiso permite consultar el legajo.</p>}
        </div>
        <Tabs value={detailTab} onValueChange={setDetailTab}>
          <TabsList className="h-auto flex-wrap justify-start">
            <TabsTrigger value="vacations">Vacaciones</TabsTrigger>{can("confidential") && <TabsTrigger value="compensation">Escalas y costos</TabsTrigger>}<TabsTrigger value="data">Datos</TabsTrigger><TabsTrigger value="contracts">Contratos</TabsTrigger><TabsTrigger value="notes">Novedades</TabsTrigger><TabsTrigger value="training">Capacitaciones</TabsTrigger><TabsTrigger value="leaves">Licencias</TabsTrigger>
            <TabsTrigger value="docs">Documentación</TabsTrigger><TabsTrigger value="history">Historial</TabsTrigger><TabsTrigger value="links">Vínculos</TabsTrigger>
          </TabsList>
          <TabsContent value="vacations"><HrVacations rights={planningRights} employeeId={record.id}/></TabsContent>
          {can("confidential") && <TabsContent value="compensation"><HrCompensation rights={planningRights} employeeId={record.id}/></TabsContent>}
          <TabsContent value="contracts"><EmployeeContracts id={record.id} busy={busy}/></TabsContent>
          <TabsContent value="data" forceMount className="data-[state=inactive]:hidden">
            {editing && conflict && <p role="alert" className="mb-3 rounded-md border border-amber-400 p-3 text-sm">Otra persona actualizó este legajo. Conservamos tu borrador; cancelá la edición para consultar la versión actual antes de volver a guardar.</p>}
            {editing && person.isError && <p role="status" className="mb-3 text-sm">Tu borrador se conserva. Reintentá actualizar el legajo antes de guardar.</p>}
            {editing && permissions.edit ? <EmployeeForm key={editing.id} employee={editing} directory={directory.data}
              confidential={permissions.confidential} busy={busy || conflict || person.isError || person.isFetching} save={save} after={() => setDraft(null)} cancel={cancel} error={mutation.error} />
              : <div className="grid gap-3">
                <details open className="rounded-md border p-3"><summary className="cursor-pointer font-medium">Datos laborales</summary>
                  <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
                    {Object.entries(employmentFields).map(([key, label]) => <div key={key}><dt className="text-muted-foreground">{label}</dt><dd>{record.data[key as keyof typeof employmentFields] ?? "—"}</dd></div>)}
                    <div><dt className="text-muted-foreground">Tipo de jornada</dt><dd>{record.data.workSchedule??"Sin informar"}</dd></div>
                    <div><dt className="text-muted-foreground">Modalidad</dt><dd>{record.data.modality ?? "—"}</dd></div>
                    <div><dt className="text-muted-foreground">Ingreso / baja</dt><dd>{displayDate(record.data.hiredOn)} / {displayDate(record.endedOn)}</dd></div>
                    <div><dt className="text-muted-foreground">Responsable</dt><dd>{record.data.responsibleId ? directory.data?.users.find(user => user.id === record.data.responsibleId)?.label ?? "Asignado" : "—"}</dd></div>
                  </dl>
                </details>
                {record.privateData && <details className="rounded-md border p-3"><summary className="cursor-pointer font-medium">Datos personales confidenciales</summary>
                  {personalSections.map(([section,keys])=><div key={section} className="mt-3 border-t pt-3">
                    <h3 className="text-sm font-semibold">{section}</h3>
                    <dl className="mt-2 grid gap-2 break-words whitespace-pre-wrap text-sm sm:grid-cols-2">
                      {keys.map(key=><div key={key}><dt className="text-muted-foreground">{personalFields[key]}</dt><dd>{record.privateData?.[key]??"Sin informar"}</dd></div>)}
                    </dl>
                  </div>)}
                </details>}
              </div>}
          </TabsContent>
          <TabsContent value="notes"><Notes person={record} directory={directory.data} permissions={permissions} save={save} busy={busy} /></TabsContent>
          <TabsContent value="training"><HrTraining people={[]} employeeId={record.id} edit={permissions.edit&&!record.endedOn} busy={busy} save={save} open={open} documents={()=>setDetailTab("docs")}/></TabsContent>
          <TabsContent value="leaves"><HrLeaves id={record.id} userId={user!.id} edit={permissions.edit&&!record.endedOn}
            confidential={permissions.confidential} busy={busy} save={save}
            showVacations={()=>setDetailTab("vacations")} notes={()=>setDetailTab("notes")} documents={()=>setDetailTab("docs")}/></TabsContent>
          <TabsContent value="docs" className="grid gap-3"><Documents person={record} edit={permissions.edit} save={save} busy={busy} />
            <HrAttachments employeeId={record.id} edit={permissions.edit} confidential={can("confidential")} busy={busy} targets={[
              ...record.documents.flatMap(doc => doc.history.map(row => ({id:row.id,kind:"submission" as const,label:doc.data.name+" · "+displayDate(row.data.presentedOn),confidential:doc.data.confidential}))),
              ...record.notes.map(note => ({id:note.id,kind:"note" as const,label:note.data.type+" · "+displayDate(note.data.startOn)+(note.data.type==="Capacitación"?" · "+note.data.description:""),confidential:note.data.confidential})),
            ]}/>
          </TabsContent>
          <TabsContent value="history"><History person={record} directory={directory.data} /></TabsContent>
          <TabsContent value="links"><Links person={record} directory={directory.data} edit={permissions.edit && can("global")} save={save} busy={busy} /></TabsContent>
        </Tabs>
      </section>}
    </>;
  } else {
    const applied = new URLSearchParams(filters);
    const filtersForm = <form className="grid items-end gap-2 sm:grid-cols-2 lg:grid-cols-5" onSubmit={submit(form => {
      const query = new URLSearchParams();
      for (const [key, entry] of form.entries()) if (String(entry).trim()) query.set(key, String(entry).trim());
      setFilters(query.size ? "?" + query.toString() : "");
    })}>
      <TextField name="search" label="Nombre o legajo" value={applied.get("search")}/>
      <SelectField name="sector" label="Sector" options={sectors} value={applied.get("sector")}/>
      <SelectField name="modality" label="Modalidad" options={modalities} value={applied.get("modality")}/>
      <SelectField name="workSchedule" label="Jornada" options={workSchedules} value={applied.get("workSchedule")}/>
      <SelectField name="status" label="Estado laboral" value={applied.get("status")} options={[{ id: "activo", label: "Activo" }, { id: "baja", label: "Baja" }]} />
      <div className="flex gap-2"><Button type="submit" size="sm">Filtrar</Button>
        <Button type="button" size="sm" variant="outline" onClick={event => { for(const field of Array.from(event.currentTarget.form?.elements??[])) if(field instanceof HTMLInputElement||field instanceof HTMLSelectElement)field.value="";setFilters(""); }}>Limpiar</Button></div>
    </form>;
    content = <Tabs value={tab} onValueChange={setTab}>
      <TabsList className="h-auto flex-wrap justify-start"><TabsTrigger value="dashboard">Resumen del día</TabsTrigger><TabsTrigger value="employees">Colaboradores</TabsTrigger><TabsTrigger value="organization">Organigrama</TabsTrigger><TabsTrigger value="training">Capacitaciones</TabsTrigger>
        {can("attendance") && <><TabsTrigger value="attendance">Asistencia y turnos</TabsTrigger><TabsTrigger value="monthly">Revisión mensual</TabsTrigger><TabsTrigger value="overtime">Horas extras</TabsTrigger></>}
        <TabsTrigger value="vacations">Vacaciones</TabsTrigger>{can("confidential") && <TabsTrigger value="compensation">Escalas y costos</TabsTrigger>}<TabsTrigger value="pending">Pendientes</TabsTrigger>{canSetup && <TabsTrigger value="setup">Configuración</TabsTrigger>}
      </TabsList>
      {["employees","pending"].includes(tab) && <div className="my-3">{filtersForm}</div>}
      <TabsContent value="vacations"><HrVacations rights={planningRights}/></TabsContent>
      {can("confidential") && <TabsContent value="compensation"><HrCompensation rights={planningRights}/></TabsContent>}
      <TabsContent value="dashboard"><HrDashboard open={open} pending={pending.data}/></TabsContent>
      {can("attendance") && <TabsContent value="attendance"><HrAttendance busy={busy}/></TabsContent>}
      {can("attendance") && <TabsContent value="monthly"><HrMonthly rights={{approve:can("approve"),confidential:can("confidential"),global:can("global"),export:can("export"),busy}}/></TabsContent>}
      <TabsContent value="organization">
        {status(org.error)}{org.isPending&&<p role="status">Cargando organigrama…</p>}
        {!org.error&&org.data&&<HrOrganigram people={org.data} filters={orgFilters} setFilters={setOrgFilters} editable={permissions.edit} busy={busy} open={open}
          save={(person,supervisorId,effectiveOn)=>save({method:"PUT",path:"/organization/"+person.id,
            body:{supervisorId,effectiveOn,expectedVersion:person.version}})}/>}
      </TabsContent>
      <TabsContent value="training">
        {status(allPeople.error)}
        <HrTraining people={allPeople.data??[]} edit={permissions.edit&&!!allPeople.data} busy={busy} save={save} open={open}/>
      </TabsContent>
      {can("attendance")&&<TabsContent value="overtime"><HrOvertime open={open}/></TabsContent>}
      <TabsContent value="employees" className="grid gap-3">
        <div className="flex flex-wrap gap-2">
          {permissions.edit && <Button size="sm" onClick={() => { mutation.reset(); setCreate(!create); }}>{create ? "Cancelar alta" : "Nuevo colaborador"}</Button>}
          <Button size="sm" variant="outline" aria-pressed={grouped} onClick={()=>setGrouped(!grouped)}>{grouped?"Vista de padrón":"Agrupar por sector"}</Button>
          {can("export") && <Button size="sm" variant="outline" asChild><a href={base + "/export" + filters}>Exportar CSV</a></Button>}
        </div>
        {create && permissions.edit && <EmployeeForm directory={directory.data} confidential={permissions.confidential} save={save} busy={busy}
          after={async res => open((await res.json() as Employee).id)} cancel={cancel} error={mutation.error}/>}
        {status(people.error)}
        {people.isPending && <p role="status">Cargando colaboradores…</p>}
        {people.data?.length === 0 && <p className="text-sm text-muted-foreground">No hay colaboradores para estos filtros o tu alcance.</p>}
        {!!people.data?.length && <p role="status" className="text-sm text-muted-foreground">{people.data.length} {people.data.length===1?"colaborador":"colaboradores"}</p>}
        {!!people.data?.length && grouped&&<div className="grid gap-2">{[...new Set(people.data.map(person=>person.sector))].sort().map(sector=>{
          const group=people.data!.filter(person=>person.sector===sector);
          return <details key={sector} open className="rounded-lg border bg-card p-3">
            <summary className="cursor-pointer font-semibold">{sector} · {group.length}</summary>
            <ul className="divide-y">{group.map(row=><li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <button className="text-left font-medium underline" onClick={()=>open(row.id)}>{row.data.lastName}, {row.data.firstName}</button>
              <span className="text-xs text-muted-foreground">{row.fileNumber} · {row.data.workSchedule??"Sin informar"} · {row.endedOn?"Baja":"Activo"}</span>
            </li>)}</ul>
          </details>;
        })}</div>}
        {!!people.data?.length && !grouped&&<div className="overflow-x-auto"><table className={tableClass}>
          <thead><tr><th>Legajo</th><th>Colaborador</th><th>Sector</th><th>Modalidad</th><th>Jornada</th><th>Estado</th></tr></thead>
          <tbody>{people.data.map(row => <tr key={row.id}>
            <td>{row.fileNumber}</td><td><button className="text-left font-medium underline" onClick={() => open(row.id)}>{row.data.lastName}, {row.data.firstName}</button></td>
            <td>{row.sector}</td><td>{row.data.modality ?? "—"}</td><td>{row.data.workSchedule??"Sin informar"}</td><td>{row.endedOn ? "Baja" : "Activo"}</td>
          </tr>)}</tbody>
        </table></div>}
      </TabsContent>
      <TabsContent value="pending" className="grid gap-3">
        <div className="max-w-64"><SelectField name="pending" label="Estado del pendiente" options={["pendiente", "registrada", "aprobada", "vencido", "por vencer"]} value={pendingFilter} onChange={setPendingFilter} /></div>
        {status(pending.error)}
        {pending.isPending && <p role="status">Cargando pendientes…</p>}
        {pending.data && <><h2 className="font-medium">Novedades</h2><PendingTable rows={pending.data.notes.filter(row => !pendingFilter || row.state === pendingFilter)} open={open} />
          <h2 className="font-medium">Documentación</h2><PendingTable rows={pending.data.documents.filter(row => !pendingFilter || row.state === pendingFilter)} open={open} /></>}
      </TabsContent>
      {canSetup && <TabsContent value="setup">
        {status(allPeople.error)}
        {allPeople.data && directory.data && <Setup directory={directory.data} people={allPeople.data} confidential={permissions.confidential} save={save} busy={busy} />}
      </TabsContent>}
    </Tabs>;
  }
  return <div className="mx-auto grid w-full max-w-6xl gap-3 p-4">
    <h1 className="text-2xl font-semibold">Recursos Humanos</h1>
    <details aria-label="Respaldo privado de RRHH" open={!backup.data?.ready} className="rounded-md border px-3 py-2 text-sm">
      <summary className="cursor-pointer font-medium">{backup.data?.ready ? "Respaldo privado verificado" : "Respaldo privado pendiente"}</summary>
      <p>{backup.data?.message ?? (backup.isError ? "No se pudo consultar el respaldo privado. Reintentá antes de guardar cambios." : "Verificando respaldo privado…")}</p>
      {backup.isError && <Button size="sm" variant="outline" onClick={() => void backup.refetch()}>Reintentar verificación</Button>}
      {backup.data?.lastVerifiedAt && <p className="text-muted-foreground">Última verificación: {formatDisplayDateTime(backup.data.lastVerifiedAt)}</p>}
      {can("backup") && can("global") && can("confidential") && <Button className="mt-2" size="sm" variant="outline"
        disabled={mutation.isPending || backup.isPending || !backup.data?.configured || backup.data?.running}
        onClick={() => save({method:"POST",path:"/backup/run",body:{}})}>Respaldar y verificar ahora</Button>}
    </details>
    {status(backup.error)}
    {status(directory.error)}
    {status(mutation.error)}
    {content}
  </div>;
}
