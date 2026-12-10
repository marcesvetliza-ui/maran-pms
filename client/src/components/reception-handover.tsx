import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/App";
import { apiRequest } from "@/lib/queryClient";
import { getArgentinaToday } from "@/lib/date-utils";
import { formatDisplayDate, formatDisplayDateTime } from "@shared/date-display";
import {
  handoverItemLink,
  handoverItemProgress,
  handoverOverdue,
  itemKey,
  type HandoverItem,
  type HandoverUser,
  type ReceptionPass,
  type ReceptionPassDetail,
} from "@shared/receptionHandover";
import { Button } from "@/components/ui/button";
const base = "/api/hospitality/handover";
const input =
  "min-w-0 rounded-md border border-input bg-background px-2 py-1.5 text-sm";
const table =
  "w-full min-w-[58rem] text-left text-sm [&_th]:p-2 [&_td]:p-2 [&_tr]:border-b";
const box = "grid min-w-0 gap-3 rounded-md border p-4";
const priorityNames: Record<string, string> = {
  low: "Baja",
  normal: "Normal",
  high: "Alta",
  critical: "Urgente",
};
const kindNames = {
  alert: "Alerta de Hospitalidad",
  stay_note: "Nota de estadía",
  general: "Pendiente general",
};
const errorText = (e: unknown) => {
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
      {errorText(error)}
    </p>
  ) : null;
}
function Field({ text, children }: { text: string; children: ReactNode }) {
  return (
    <label className="grid min-w-0 gap-1 text-sm">
      {text}
      {children}
    </label>
  );
}
function useRead<T>(path: string, enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["reception-handover", user?.id, path],
    enabled,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    queryFn: async () =>
      (await apiRequest("GET", base + path)).json() as Promise<T>,
  });
}
function useWrite() {
  const q = useQueryClient();
  return useMutation({
    mutationFn: async (a: {
      method: "POST" | "PUT";
      path: string;
      body: unknown;
    }) => {
      const r = await apiRequest(a.method, base + a.path, a.body);
      return r.status === 204 ? null : r.json();
    },
    onSettled: async () => {
      await Promise.all([
        q.invalidateQueries({ queryKey: ["reception-handover"] }),
        ...[
          "/api/hospitality/dashboard",
          "/api/hospitality/alerts",
          "/api/hospitality/stay-notes/active",
          "/api/notifications",
          "/api/notifications/unread-count",
        ].map((path) => q.invalidateQueries({ queryKey: [path] })),
      ]);
    },
  });
}
function Owner({
  value,
  onChange,
  users,
  disabled,
  current,
}: {
  value: string;
  onChange: (id: string) => void;
  users: HandoverUser[];
  disabled?: boolean;
  current?: HandoverItem;
}) {
  return (
    <select
      aria-label="Responsable del seguimiento"
      className={input}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">Sin asignar</option>
      {value && !users.some((u) => u.id === value) && (
        <option value={value}>
          {current?.followup.ownerName || "Responsable anterior"}
        </option>
      )}
      {users.map((u) => (
        <option key={u.id} value={u.id}>
          {u.name}
        </option>
      ))}
    </select>
  );
}
function Priority({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (s: string) => void;
  disabled?: boolean;
}) {
  return (
    <select
      aria-label="Prioridad"
      className={input}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    >
      {Object.entries(priorityNames).map(([key, name]) => (
        <option key={key} value={key}>
          {name}
        </option>
      ))}
    </select>
  );
}
function GeneralForm({
  users,
  onCreated,
}: {
  users: HandoverUser[];
  onCreated: (item: HandoverItem) => void;
}) {
  const [draft, setDraft] = useState({
    title: "",
    description: "",
    priority: "normal",
    ownerId: "",
    dueOn: "",
  });
  const [attempt, setAttempt] = useState(false);
  const request = useRef<any>(null);
  const write = useWrite();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const body = request.current ?? {
      ...draft,
      ownerId: draft.ownerId || null,
      dueOn: draft.dueOn || null,
      requestId: crypto.randomUUID(),
    };
    request.current = body;
    setAttempt(true);
    try {
      const result = await write.mutateAsync({
        method: "POST",
        path: "/general",
        body,
      });
      request.current = null;
      setAttempt(false);
      onCreated(result);
    } catch (e) {
      if (e instanceof Error && /^400:/.test(e.message)) {
        request.current = null;
        setAttempt(false);
      }
    }
  };
  const disabled = attempt || write.isPending;
  return (
    <form
      className={box}
      onSubmit={submit}
      aria-label="Crear pendiente general"
    >
      <h3 className="font-semibold">Pendiente general sin reserva</h3>
      <Field text="Título">
        <input
          aria-label="Título"
          required
          maxLength={180}
          className={input}
          value={draft.title}
          disabled={disabled}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
        />
      </Field>
      <Field text="Detalle">
        <textarea
          aria-label="Detalle"
          maxLength={2000}
          className={input}
          value={draft.description}
          disabled={disabled}
          onChange={(e) => setDraft({ ...draft, description: e.target.value })}
        />
      </Field>
      <div className="grid gap-2 sm:grid-cols-3">
        <Field text="Prioridad">
          <Priority
            value={draft.priority}
            onChange={(s) => setDraft({ ...draft, priority: s })}
            disabled={disabled}
          />
        </Field>
        <Field text="Responsable del seguimiento">
          <Owner
            value={draft.ownerId}
            onChange={(s) => setDraft({ ...draft, ownerId: s })}
            users={users}
            disabled={disabled}
          />
        </Field>
        <Field text="Vencimiento opcional">
          <input
            aria-label="Vencimiento opcional"
            type="date"
            className={input}
            value={draft.dueOn}
            disabled={disabled}
            onChange={(e) => setDraft({ ...draft, dueOn: e.target.value })}
          />
        </Field>
      </div>
      <Alert error={write.error} />
      {attempt && write.isError && (
        <p className="text-sm">
          Conservamos el envío. Reintentarlo usa la misma referencia y no crea
          otro pendiente.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button disabled={write.isPending} type="submit">
          {write.isPending
            ? "Guardando…"
            : attempt
              ? "Reintentar el mismo pendiente"
              : "Crear pendiente"}
        </Button>
        {attempt && !write.isPending && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              request.current = null;
              setAttempt(false);
              write.reset();
            }}
          >
            Revisar la lista y editar el intento
          </Button>
        )}
      </div>
    </form>
  );
}
function Followup({
  item,
  users,
  blocked,
}: {
  item: HandoverItem;
  users: HandoverUser[];
  blocked: boolean;
}) {
  const [draft, setDraft] = useState(() => ({
    ownerId: item.followup.ownerId || "",
    dueOn: item.followup.dueOn || "",
    expectedVersion: item.followup.version,
  }));
  const write = useWrite();
  const changed = draft.expectedVersion !== item.followup.version;
  return (
    <form
      className="grid gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          const result = await write.mutateAsync({
            method: "PUT",
            path: `/items/${item.kind}/${encodeURIComponent(item.id)}/followup`,
            body: {
              ...draft,
              ownerId: draft.ownerId || null,
              dueOn: draft.dueOn || null,
            },
          });
          setDraft((d) => ({ ...d, expectedVersion: result.followup.version }));
        } catch {}
      }}
    >
      <h4 className="font-medium">Seguimiento de Recepción</h4>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field text="Responsable del seguimiento">
          <Owner
            value={draft.ownerId}
            onChange={(s) => setDraft({ ...draft, ownerId: s })}
            users={users}
            current={item}
            disabled={blocked || write.isPending}
          />
        </Field>
        <Field text="Vencimiento del seguimiento">
          <input
            aria-label="Vencimiento del seguimiento"
            type="date"
            className={input}
            value={draft.dueOn}
            disabled={blocked || write.isPending}
            onChange={(e) => setDraft({ ...draft, dueOn: e.target.value })}
          />
        </Field>
      </div>
      {changed && (
        <div
          role="status"
          className="grid gap-2 rounded-md border border-amber-400 p-3 text-sm"
        >
          <p>
            Otra persona actualizó el seguimiento. Actual:{" "}
            {item.followup.ownerName || "Sin asignar"} · Vence{" "}
            {item.followup.dueOn
              ? formatDisplayDate(item.followup.dueOn)
              : "sin fecha"}
            . Tu borrador sigue aquí.
          </p>
          <Button
            type="button"
            variant="outline"
            className="justify-self-start"
            onClick={() => {
              setDraft({ ...draft, expectedVersion: item.followup.version });
              write.reset();
            }}
          >
            Usar versión actual conservando mi borrador
          </Button>
        </div>
      )}
      <Alert error={write.error} />
      <Button
        type="submit"
        variant="outline"
        className="justify-self-start"
        disabled={blocked || write.isPending || changed}
      >
        Guardar seguimiento
      </Button>
    </form>
  );
}
function GeneralEdit({
  item,
  blocked,
}: {
  item: HandoverItem;
  blocked: boolean;
}) {
  const [draft, setDraft] = useState(() => ({
    title: item.title,
    description: item.description,
    priority: item.priority,
    expectedFingerprint: item.sourceFingerprint,
  }));
  const write = useWrite();
  const changed = draft.expectedFingerprint !== item.sourceFingerprint;
  return (
    <form
      className="grid gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          const result = await write.mutateAsync({
            method: "PUT",
            path: "/general/" + encodeURIComponent(item.id),
            body: draft,
          });
          setDraft({ ...draft, expectedFingerprint: result.sourceFingerprint });
        } catch {}
      }}
    >
      <Field text="Corregir título">
        <input
          aria-label="Corregir título"
          required
          maxLength={180}
          className={input}
          value={draft.title}
          disabled={blocked || write.isPending}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
        />
      </Field>
      <Field text="Corregir detalle">
        <textarea
          aria-label="Corregir detalle"
          className={input}
          maxLength={2000}
          value={draft.description}
          disabled={blocked || write.isPending}
          onChange={(e) => setDraft({ ...draft, description: e.target.value })}
        />
      </Field>
      <Priority
        value={draft.priority}
        onChange={(s) => setDraft({ ...draft, priority: s })}
        disabled={blocked || write.isPending}
      />
      {changed && (
        <div role="status" className="grid gap-2 text-sm">
          <p>
            El título o el estado cambiaron. El contenido actual figura arriba;
            tu borrador se conserva.
          </p>
          <Button
            type="button"
            variant="outline"
            className="justify-self-start"
            onClick={() => {
              setDraft({
                ...draft,
                expectedFingerprint: item.sourceFingerprint,
              });
              write.reset();
            }}
          >
            Revisé el contenido actual
          </Button>
        </div>
      )}
      <Alert error={write.error} />
      <Button
        type="submit"
        className="justify-self-start"
        variant="outline"
        disabled={blocked || write.isPending || changed}
      >
        Guardar corrección
      </Button>
    </form>
  );
}
function SourceAction({
  item,
  blocked,
}: {
  item: HandoverItem;
  blocked: boolean;
}) {
  const [note, setNote] = useState(""),
    [attempt, setAttempt] = useState(false);
  const request = useRef<any>(null),
    write = useWrite();
  const action = item.isResolved ? "reopen" : "resolve";
  return (
    <form
      className="grid gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const body = request.current ?? {
          action,
          expectedFingerprint: item.sourceFingerprint,
          note,
        };
        request.current = body;
        setAttempt(true);
        try {
          await write.mutateAsync({
            method: "POST",
            path: `/items/${item.kind}/${encodeURIComponent(item.id)}/action`,
            body,
          });
          request.current = null;
          setAttempt(false);
          setNote("");
        } catch {}
      }}
    >
      <Field text="Comentario de resolución o reapertura (opcional)">
        <textarea
          aria-label="Comentario de resolución o reapertura (opcional)"
          className={input}
          maxLength={1000}
          value={note}
          disabled={blocked || attempt || write.isPending}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
      <Alert error={write.error} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={blocked || write.isPending}>
          {write.isPending
            ? "Guardando…"
            : attempt
              ? "Reintentar la misma acción"
              : action === "resolve"
                ? "Marcar pendiente como resuelto"
                : "Reabrir pendiente general"}
        </Button>
        {attempt && !write.isPending && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              request.current = null;
              setAttempt(false);
              write.reset();
            }}
          >
            Revisar estado y preparar otra acción
          </Button>
        )}
      </div>
    </form>
  );
}
function ItemDetail({
  source,
  users,
}: {
  source: { kind: string; id: string };
  users: HandoverUser[];
}) {
  const q = useRead<{
    item: HandoverItem;
    events: Array<{
      actor: string;
      description: string;
      details: string;
      timestamp: string;
    }>;
  }>(`/items/${source.kind}/${encodeURIComponent(source.id)}`);
  const [edit, setEdit] = useState(false);
  const item = q.data?.item;
  return (
    <section className={box} aria-label="Detalle del pendiente">
      <Alert error={q.error} />
      {q.isPending && <p role="status">Consultando pendiente…</p>}
      {item && (
        <>
          <div>
            <h3 className="font-semibold">{item.title}</h3>
            <p className="text-sm text-muted-foreground">
              {kindNames[item.kind]} ·{" "}
              {priorityNames[item.priority] || item.priority} ·{" "}
              {item.isResolved
                ? "Resuelto"
                : item.sourceStatus === "in_progress"
                  ? "En proceso"
                  : "Pendiente"}
            </p>
            {item.reservationId && (
              <p className="text-sm">
                {item.guestName || "Huésped"} · Habitación{" "}
                {item.roomNumber || "sin asignar"} ·{" "}
                {item.reservationCode || item.reservationId}
              </p>
            )}
          </div>
          <p className="whitespace-pre-wrap break-words text-sm">
            {item.description}
          </p>
          {!item.relevant && (
            <p className="rounded-md border border-amber-400 p-2 text-sm">
              La reserva cambió, finalizó o está fuera de las próximas llegadas.
              El seguimiento sigue visible hasta que se gestione.
            </p>
          )}
          {item.isResolved && (
            <p className="text-sm">
              Resuelto por {item.resolvedBy || "Operador"}
              {item.resolvedAt
                ? " · " + formatDisplayDateTime(item.resolvedAt)
                : ""}
              .
            </p>
          )}
          {handoverItemLink(item) && (
            <a
              className="justify-self-start text-sm underline"
              href={handoverItemLink(item)!}
            >
              Ver nota o alerta en Hospitalidad
            </a>
          )}
          <Followup
            key={itemKey(item)}
            item={item}
            users={users}
            blocked={q.isError}
          />
          {item.kind === "general" && (
            <>
              <Button
                type="button"
                className="justify-self-start"
                variant="outline"
                onClick={() => setEdit(!edit)}
              >
                {edit ? "Cerrar corrección" : "Corregir pendiente general"}
              </Button>
              {edit && <GeneralEdit item={item} blocked={q.isError} />}
            </>
          )}
          {(!item.isResolved || item.kind === "general") && (
            <SourceAction
              key={itemKey(item) + (item.isResolved ? "reopen" : "resolve")}
              item={item}
              blocked={q.isError}
            />
          )}
          <details>
            <summary className="cursor-pointer text-sm font-medium">
              Historial del seguimiento
            </summary>
            {q.data?.events.length ? (
              q.data.events.map((ev, index) => {
                let note = "";
                try {
                  note = JSON.parse(ev.details).note || "";
                } catch {}
                return (
                  <p
                    className="mt-2 whitespace-pre-wrap break-words text-sm"
                    key={index}
                  >
                    {formatDisplayDateTime(ev.timestamp)} · {ev.actor} ·{" "}
                    {ev.description}
                    {note ? " · " + note : ""}
                  </p>
                );
              })
            ) : (
              <p className="mt-2 text-sm">
                Sin acciones de pase registradas para este origen.
              </p>
            )}
          </details>
        </>
      )}
    </section>
  );
}
function Composer({
  selected,
  users,
  passes,
  onLock,
  onCreated,
}: {
  selected: HandoverItem[];
  users: HandoverUser[];
  passes: ReceptionPass[];
  onLock: (locked: boolean) => void;
  onCreated: (id: string) => void;
}) {
  const [title, setTitle] = useState("Recepción"),
    [message, setMessage] = useState(""),
    [recipientId, setRecipientId] = useState("");
  const [attempt, setAttempt] = useState<any>(null),
    [confirmed, setConfirmed] = useState(false);
  const request = useRef<any>(null),
    write = useWrite();
  const finish = (id: string) => {
    request.current = null;
    setAttempt(null);
    setConfirmed(true);
    setMessage("");
    onLock(false);
    onCreated(id);
  };
  useEffect(() => {
    const found =
      attempt && passes.find((p) => p.requestId === attempt.requestId);
    if (found) {
      finish(found.id);
      write.reset();
    }
  }, [passes, attempt]);
  return (
    <form
      className={box}
      aria-label="Preparar pase"
      onSubmit={async (e) => {
        e.preventDefault();
        setConfirmed(false);
        const body = request.current ?? {
          requestId: crypto.randomUUID(),
          title,
          message,
          recipientId: recipientId || null,
          items: selected.map((i) => ({ kind: i.kind, id: i.id })),
        };
        request.current = body;
        setAttempt(body);
        onLock(true);
        try {
          const result = await write.mutateAsync({
            method: "POST",
            path: "/passes",
            body,
          });
          finish(result.id);
        } catch (e) {
          if (e instanceof Error && /^400:/.test(e.message)) {
            request.current = null;
            setAttempt(null);
            onLock(false);
          }
        }
      }}
    >
      <h3 className="font-semibold">Preparar pase de turno</h3>
      <p className="text-sm">
        {selected.length} pendientes seleccionados. Se conservará cómo estaban
        al preparar el pase. Podés entregar un pase informativo sin seleccionar
        pendientes.
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field text="Referencia del pase">
          <input
            aria-label="Referencia del pase"
            required
            maxLength={180}
            className={input}
            value={title}
            disabled={!!attempt || write.isPending}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Field>
        <Field text="Dirigido a (opcional)">
          <select
            aria-label="Dirigido a (opcional)"
            className={input}
            value={recipientId}
            disabled={!!attempt || write.isPending}
            onChange={(e) => setRecipientId(e.target.value)}
          >
            <option value="">Recepción / próximo turno</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field text="Mensaje para el próximo turno">
        <textarea
          aria-label="Mensaje para el próximo turno"
          className={input}
          maxLength={2000}
          value={message}
          disabled={!!attempt || write.isPending}
          onChange={(e) => setMessage(e.target.value)}
        />
      </Field>
      {!!selected.length && (
        <details>
          <summary className="cursor-pointer text-sm">Ver selección</summary>
          <ul className="list-disc pl-5 text-sm">
            {selected.map((i) => (
              <li key={itemKey(i)}>{i.title}</li>
            ))}
          </ul>
        </details>
      )}
      <Alert error={!confirmed && write.error} />
      {confirmed && (
        <p role="status" className="text-sm">
          Pase guardado. Podés consultar su recepción en el historial.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={write.isPending}>
          {write.isPending
            ? "Guardando pase…"
            : attempt
              ? "Reintentar el mismo pase"
              : "Guardar pase de turno"}
        </Button>
        {attempt && !write.isPending && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              request.current = null;
              setAttempt(null);
              write.reset();
              onLock(false);
            }}
          >
            Consultar historial y editar el intento
          </Button>
        )}
      </div>
    </form>
  );
}
function PassDetail({
  id,
  onOpen,
}: {
  id: string;
  onOpen: (source: HandoverItem) => void;
}) {
  const { user } = useAuth(),
    q = useRead<ReceptionPassDetail>("/passes/" + encodeURIComponent(id)),
    write = useWrite();
  const [message, setMessage] = useState("");
  const p = q.data,
    own = p?.receipts.find((r) => r.id === user?.id);
  return (
    <section className={box} aria-label="Detalle del pase">
      <Alert error={q.error} />
      {q.isPending && <p role="status">Consultando pase…</p>}
      {p && (
        <>
          <div>
            <h3 className="font-semibold">{p.title}</h3>
            <p className="text-sm">
              Preparado por {p.createdByName} ·{" "}
              {formatDisplayDateTime(p.createdAt)} · Dirigido a{" "}
              {p.recipientName || "Recepción / próximo turno"}
            </p>
          </div>
          <p className="whitespace-pre-wrap break-words text-sm">
            {p.message || "Sin mensaje adicional."}
          </p>
          <p className="text-sm text-muted-foreground">
            Leer este pase no deja una constancia de recepción. Recibirlo
            tampoco resuelve los pendientes.
          </p>
          {p.items.length ? (
            <div className="max-h-72 overflow-auto rounded-md border">
              <table className={table}>
                <thead>
                  <tr>
                    <th>Pendiente al preparar el pase</th>
                    <th>Responsable entonces</th>
                    <th>Estado actual</th>
                    <th>Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {p.items.map((i, index) => (
                    <tr key={itemKey(i)}>
                      <td>
                        <p className="font-medium">{i.title}</p>
                        <p>
                          {i.guestName || "General"}
                          {i.roomNumber ? " · Hab. " + i.roomNumber : ""}
                        </p>
                      </td>
                      <td>
                        {i.followup.ownerName || "Sin asignar"}
                        {i.followup.dueOn
                          ? " · " + formatDisplayDate(i.followup.dueOn)
                          : ""}
                      </td>
                      <td>{handoverItemProgress(i, p.current[index])}</td>
                      <td>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={!p.current[index]}
                          onClick={() => onOpen(p.current[index]!)}
                        >
                          Ver pendiente actual
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm">Pase sin pendientes vinculados.</p>
          )}
          <h4 className="font-medium">Constancias de recepción</h4>
          {p.receipts.length ? (
            p.receipts.map((r) => (
              <p className="whitespace-pre-wrap break-words text-sm" key={r.id}>
                {r.name} · {formatDisplayDateTime(r.at)}
                {r.message ? " · " + r.message : ""}
              </p>
            ))
          ) : (
            <p className="text-sm">Todavía no fue recibido.</p>
          )}
          {!own && (
            <form
              className="grid gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await write.mutateAsync({
                    method: "POST",
                    path: `/passes/${encodeURIComponent(id)}/receive`,
                    body: { message },
                  });
                } catch {}
              }}
            >
              <Field text="Comentario al recibir (opcional)">
                <textarea
                  aria-label="Comentario al recibir (opcional)"
                  className={input}
                  maxLength={1000}
                  value={message}
                  disabled={q.isError || write.isPending}
                  onChange={(e) => setMessage(e.target.value)}
                />
              </Field>
              <Alert error={write.error} />
              <Button
                type="submit"
                className="justify-self-start"
                disabled={q.isError || write.isPending}
              >
                {write.isPending
                  ? "Registrando…"
                  : "Dejar constancia de recepción"}
              </Button>
            </form>
          )}
          {own && (
            <p role="status" className="text-sm">
              Ya dejaste tu constancia de recepción.
            </p>
          )}
        </>
      )}
    </section>
  );
}
export function ReceptionHandover({
  onStayNotes,
}: {
  onStayNotes: () => void;
}) {
  const [filters, setFilters] = useState({
      search: "",
      ownerId: "",
      priority: "",
      includeInactive: false,
      showResolved: false,
    }),
    [applied, setApplied] = useState(filters),
    [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Map<string, HandoverItem>>(
      () => new Map(),
    ),
    [locked, setLocked] = useState(false),
    [selectionError, setSelectionError] = useState("");
  const [source, setSource] = useState<HandoverItem | null>(null),
    [newGeneral, setNewGeneral] = useState(false),
    [selectedPass, setSelectedPass] = useState(""),
    [historyPage, setHistoryPage] = useState(1),
    [pendingOnly, setPendingOnly] = useState(false);
  const users = useRead<HandoverUser[]>("/users");
  const query = new URLSearchParams({
    ...Object.fromEntries(
      Object.entries(applied).map(([k, v]) => [k, String(v)]),
    ),
    page: String(page),
  }).toString();
  const board = useRead<{
    total: number;
    overdue: number;
    page: number;
    pageSize: number;
    items: HandoverItem[];
  }>("/board?" + query);
  const history = useRead<{
    total: number;
    page: number;
    pageSize: number;
    passes: ReceptionPass[];
  }>(`/passes?page=${historyPage}&pendingOnly=${pendingOnly}`);
  const pick = (items: HandoverItem[], add: boolean) => {
    setSelected((old) => {
      const next = new Map(old);
      for (const i of items)
        add ? next.set(itemKey(i), i) : next.delete(itemKey(i));
      if (next.size > 200) {
        setSelectionError(
          "Podés incluir hasta 200 pendientes en un pase. Conservamos la selección anterior.",
        );
        return old;
      }
      setSelectionError("");
      return next;
    });
  };
  const open = (i: HandoverItem) => {
    setSource(i);
    setNewGeneral(false);
    setTimeout(
      () =>
        document
          .getElementById("reception-pending-detail")
          ?.scrollIntoView?.({ block: "start", behavior: "smooth" }),
      0,
    );
  };
  return (
    <div className="grid min-w-0 gap-4 [&_button]:whitespace-normal [&_button]:h-auto [&_button]:min-h-9 [&_h3]:break-words">
      <div>
        <h2 className="text-lg font-semibold">Pase de turno de Recepción</h2>
        <p className="text-sm text-muted-foreground">
          Entregá pendientes, dejá responsables y registrá quién recibió el
          pase. Los pendientes pueden seguir abiertos; este pase no abre ni
          cierra Caja.
        </p>
      </div>
      <section className={box}>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setNewGeneral(!newGeneral)}>
            {newGeneral ? "Cerrar nuevo pendiente" : "Nuevo pendiente general"}
          </Button>
          <Button variant="outline" onClick={onStayNotes}>
            Crear nota vinculada a una estadía
          </Button>
          <Button
            variant="outline"
            disabled={board.isFetching}
            onClick={() => void board.refetch()}
          >
            Actualizar pendientes
          </Button>
        </div>
        <form
          className="grid items-end gap-2 sm:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            setApplied(filters);
            setPage(1);
          }}
        >
          <Field text="Buscar pendiente, huésped o habitación">
            <input
              aria-label="Buscar pendiente, huésped o habitación"
              className={input}
              value={filters.search}
              maxLength={120}
              onChange={(e) =>
                setFilters({ ...filters, search: e.target.value })
              }
            />
          </Field>
          <Field text="Filtrar responsable">
            <select
              aria-label="Filtrar responsable"
              className={input}
              value={filters.ownerId}
              onChange={(e) =>
                setFilters({ ...filters, ownerId: e.target.value })
              }
            >
              <option value="">Todos</option>
              <option value="unassigned">Sin asignar</option>
              {users.data?.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </Field>
          <Field text="Filtrar prioridad">
            <select
              aria-label="Filtrar prioridad"
              className={input}
              value={filters.priority}
              onChange={(e) =>
                setFilters({ ...filters, priority: e.target.value })
              }
            >
              <option value="">Todas</option>
              {Object.entries(priorityNames).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={filters.includeInactive}
              onChange={(e) =>
                setFilters({ ...filters, includeInactive: e.target.checked })
              }
            />
            Incluir estadías anteriores, canceladas y otras fechas
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={filters.showResolved}
              onChange={(e) =>
                setFilters({ ...filters, showResolved: e.target.checked })
              }
            />
            Mostrar también resueltos
          </label>
          <Button
            type="submit"
            className="justify-self-start"
            variant="outline"
          >
            Aplicar filtros
          </Button>
        </form>
        <p className="text-sm text-muted-foreground">
          Se muestran las estadías actuales, las próximas llegadas de siete días
          y los seguimientos ya asignados o entregados. Los generales permanecen
          hasta que se resuelven.
        </p>
        <Alert error={users.error} />
        <Alert error={board.error} />
        {board.isPending && <p role="status">Consultando pendientes…</p>}
        {board.data && (
          <>
            <p className="text-sm">
              {board.data.total} resultados · {board.data.overdue} vencidos ·{" "}
              {selected.size} seleccionados para el pase
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={locked}
                onClick={() => pick(board.data!.items, true)}
              >
                Incluir esta página
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={locked}
                onClick={() => setSelected(new Map())}
              >
                Limpiar selección
              </Button>
            </div>
            {selectionError && (
              <p role="alert" className="text-sm text-destructive">
                {selectionError}
              </p>
            )}
            <div className="max-h-[30rem] overflow-auto rounded-md border">
              <table className={table}>
                <thead>
                  <tr>
                    <th>Incluir</th>
                    <th>Pendiente / origen</th>
                    <th>Huésped / habitación</th>
                    <th>Prioridad</th>
                    <th>Responsable</th>
                    <th>Vence</th>
                    <th>Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {board.data.items.map((i) => (
                    <tr key={itemKey(i)}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={"Incluir " + i.title}
                          checked={selected.has(itemKey(i))}
                          disabled={locked}
                          onChange={(e) => pick([i], e.target.checked)}
                        />
                      </td>
                      <td>
                        <p className="font-medium">{i.title}</p>
                        <p className="text-xs text-muted-foreground">
                          {kindNames[i.kind]} ·{" "}
                          {i.isResolved
                            ? "Resuelto"
                            : i.sourceStatus === "in_progress"
                              ? "En proceso"
                              : "Pendiente"}
                          {!i.relevant ? " · Revisar estadía" : ""}
                        </p>
                      </td>
                      <td>
                        {i.guestName || "General"}
                        {i.roomNumber ? " · Hab. " + i.roomNumber : ""}
                      </td>
                      <td>{priorityNames[i.priority] || i.priority}</td>
                      <td>{i.followup.ownerName || "Sin asignar"}</td>
                      <td
                        className={
                          handoverOverdue(i, getArgentinaToday())
                            ? "font-medium text-destructive"
                            : ""
                        }
                      >
                        {i.followup.dueOn
                          ? formatDisplayDate(i.followup.dueOn)
                          : "Sin fecha"}
                      </td>
                      <td>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => open(i)}
                        >
                          Ver / gestionar
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!board.data.items.length && (
              <p className="text-sm">No hay pendientes para estos filtros.</p>
            )}
            <div className="flex items-center gap-2 text-sm">
              <Button
                variant="outline"
                size="sm"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                Página anterior
              </Button>
              <span>Página {page}</span>
              <Button
                variant="outline"
                size="sm"
                disabled={page * 50 >= board.data.total}
                onClick={() => setPage(page + 1)}
              >
                Página siguiente
              </Button>
            </div>
          </>
        )}
      </section>
      {newGeneral && (
        <GeneralForm
          users={users.data ?? []}
          onCreated={(i) => {
            setNewGeneral(false);
            open(i);
          }}
        />
      )}
      {source && (
        <div id="reception-pending-detail">
          <ItemDetail
            key={itemKey(source)}
            source={source}
            users={users.data ?? []}
          />
        </div>
      )}
      <Composer
        selected={[...selected.values()]}
        users={users.data ?? []}
        passes={history.data?.passes ?? []}
        onLock={setLocked}
        onCreated={(id) => {
          setSelected(new Map());
          setSelectedPass(id);
          setHistoryPage(1);
          setPendingOnly(false);
        }}
      />
      <section className={box}>
        <h3 className="font-semibold">Historial de pases</h3>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={pendingOnly}
            onChange={(e) => {
              setPendingOnly(e.target.checked);
              setHistoryPage(1);
            }}
          />
          Sólo pases sin constancia de recepción
        </label>
        <Alert error={history.error} />
        {history.isPending && <p role="status">Consultando pases…</p>}
        {history.data && (
          <>
            <p className="text-sm">
              {history.data.total} pases · Página {historyPage}
            </p>
            <div className="grid gap-2">
              {history.data.passes.map((p) => (
                <button
                  type="button"
                  className={
                    "rounded-md border p-3 text-left text-sm " +
                    (p.id === selectedPass ? "ring-2 ring-primary" : "")
                  }
                  key={p.id}
                  onClick={() => setSelectedPass(p.id)}
                >
                  <span className="font-medium">{p.title}</span> ·{" "}
                  {formatDisplayDateTime(p.createdAt)} · {p.createdByName}
                  <br />
                  {p.itemCount} pendientes vinculados ·{" "}
                  {p.receipts.length
                    ? "Recibido por " + p.receipts.map((r) => r.name).join(", ")
                    : "Sin recibir"}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={historyPage === 1}
                onClick={() => setHistoryPage(historyPage - 1)}
              >
                Pases anteriores
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={historyPage * 20 >= history.data.total}
                onClick={() => setHistoryPage(historyPage + 1)}
              >
                Más pases
              </Button>
            </div>
          </>
        )}
      </section>
      {selectedPass && (
        <PassDetail key={selectedPass} id={selectedPass} onOpen={open} />
      )}
    </div>
  );
}

// Previous pass snapshots remain consultable; this view creates no receipts or
// new pass workflow and never changes a source state.
export function LegacyHandoverHistory() {
  const [page, setPage] = useState(1),
    [selected, setSelected] = useState<string | null>(null);
  const list = useRead<{ total: number; passes: ReceptionPass[] }>(
    `/passes?page=${page}&pendingOnly=false`,
  );
  const detail = useRead<ReceptionPassDetail>(
    "/passes/" + encodeURIComponent(selected ?? ""),
    !!selected,
  );
  return (
    <section className={box}>
      <h3 className="font-semibold">Pases anteriores · solo consulta</h3>
      <Alert error={list.error} />
      {list.data?.passes.map((p) => (
        <Button
          key={p.id}
          variant="outline"
          className="h-auto whitespace-normal justify-start text-left"
          onClick={() => setSelected(p.id)}
        >
          {formatDisplayDateTime(p.createdAt)} · {p.title} · {p.createdByName}
        </Button>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={page === 1}
          onClick={() => setPage(page - 1)}
        >
          Anterior
        </Button>
        <Button
          variant="outline"
          disabled={!list.data || page * 20 >= list.data.total}
          onClick={() => setPage(page + 1)}
        >
          Siguiente
        </Button>
      </div>
      {selected && (
        <>
          <Alert error={detail.error} />
          {detail.data && (
            <div className="space-y-3">
              <h4 className="font-medium">{detail.data.title}</h4>
              <p className="text-sm whitespace-pre-wrap break-words">
                {detail.data.message}
              </p>
              {detail.data.items.map((i, n) => (
                <article
                  key={itemKey(i)}
                  className="rounded-md border p-3 text-sm"
                >
                  <p className="font-medium">{i.title}</p>
                  <p className="whitespace-pre-wrap break-words">
                    {i.description}
                  </p>
                  <p>
                    {i.guestName}{" "}
                    {i.roomNumber ? " · Hab. " + i.roomNumber : ""}
                  </p>
                  <p>{handoverItemProgress(i, detail.data!.current[n])}</p>
                </article>
              ))}
              {detail.data.receipts.map((r) => (
                <p className="text-sm" key={r.id}>
                  Recibido por {r.name} · {formatDisplayDateTime(r.at)} ·{" "}
                  {r.message}
                </p>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
