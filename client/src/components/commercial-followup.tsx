import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearch } from "wouter";
import { useAuth } from "@/App";
import { apiRequest } from "@/lib/queryClient";
import { formatDisplayDate } from "@shared/date-display";
import { formatHotelDateTime } from "@/lib/hotelTime";
import {
  COMMERCIAL as P,
  COMMERCIAL_ROOT as ROOT,
  COMMERCIAL_VIEWS,
  COMMERCIAL_OUTCOMES,
  commercialCreate,
  commercialEdit,
  type CommercialOpportunity as Opportunity,
  type CommercialLink,
  type CommercialLookup,
} from "@shared/commercialFollowup";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Plus,
  Search,
  CalendarDays,
  Phone,
  Mail,
  UserRound,
  ArrowUpRight,
  CheckCircle2,
  MessageSquare,
  History,
  ShieldOff,
  Loader2,
  RefreshCw,
  NotebookPen,
  Link2,
  AlertTriangle,
} from "lucide-react";
const call = async (path: string, body?: unknown) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      apiRequest(body === undefined ? "GET" : "POST", ROOT + path, body).then(
        (r) => r.json(),
      ),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                "No se pudo confirmar la respuesta. Conservamos los datos del envío para consultar o reintentar.",
              ),
            ),
          20000,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};
const message = (e: any) => {
  try {
    return (
      JSON.parse(String(e.message).replace(/^\d{3}:\s*/, "")).message ||
      e.message
    );
  } catch {
    return e.message || "No se pudo completar. Conservamos tus datos.";
  }
};
const draft = () => ({
  name: "",
  email: "",
  phone: "",
  interest: "",
  nextAction: "",
  nextOn: null as string | null,
  ownerId: null as string | null,
  notes: "",
  source: null as CommercialLink | null,
});
type Draft = ReturnType<typeof draft>;
type Pending = { path: string; body: any; label: string };
const channels = {
  phone: "Llamada",
  email: "Correo",
  whatsapp: "WhatsApp",
  in_person: "En persona",
  other: "Otro",
};
const activityLabels: Record<string, string> = {
  created: "Consulta registrada",
  edited: "Datos o próxima acción actualizados",
  contact: "Contacto registrado",
  close: "Seguimiento cerrado",
  reopen: "Seguimiento reabierto",
  preference: "Preferencia de contacto actualizada",
};
function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      {children}
    </div>
  );
}
function Lookup({
  value,
  onSelect,
  label = "Vincular con",
  locked = false,
}: {
  value: CommercialLink | null;
  onSelect: (link: CommercialLink | null, item?: CommercialLookup) => void;
  label?: string;
  locked?: boolean;
}) {
  const [type, setType] = useState<CommercialLink["type"]>(
      value?.type ?? "quote",
    ),
    [search, setSearch] = useState("");
  const {
    data = [],
    isFetching,
    error,
  } = useQuery<CommercialLookup[]>({
    queryKey: [ROOT, "lookup", type, search],
    queryFn: () =>
      call("/lookup?type=" + type + "&q=" + encodeURIComponent(search)),
    enabled: search.trim().length >= 2 && !locked,
  });
  return (
    <div className="space-y-2">
      <Label>
        {label}{" "}
        <span className="text-muted-foreground font-normal">(opcional)</span>
      </Label>
      {value ? (
        <div className="rounded-lg border bg-muted/30 p-3 flex gap-3 items-center">
          <Link2 className="h-4 w-4 shrink-0" />
          <span className="text-sm flex-1">
            {search ||
              {
                guest: "Huésped vinculado",
                reservation: "Reserva vinculada",
                quote: "Presupuesto vinculado",
              }[value.type]}
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              onSelect(null);
              setSearch("");
            }}
          >
            Quitar vínculo
          </Button>
        </div>
      ) : (
        <>
          <div className="flex flex-col sm:flex-row gap-2">
            <select
              aria-label="Tipo de vínculo"
              className="h-10 border rounded-md bg-background px-2 text-sm"
              value={type}
              onChange={(e) => {
                setType(e.target.value as CommercialLink["type"]);
                setSearch("");
              }}
            >
              <option value="quote">Presupuesto</option>
              <option value="guest">Huésped</option>
              <option value="reservation">Reserva</option>
            </select>
            <Input
              aria-label="Buscar vínculo"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscá por nombre o código…"
              className="min-w-0"
            />
          </div>
          {isFetching && (
            <p className="text-xs text-muted-foreground">Buscando…</p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {message(error)}
            </p>
          )}
          {!!data.length && search.length >= 2 && (
            <div className="rounded-lg border max-h-44 overflow-auto">
              {data.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  className="block w-full text-left px-3 py-2 text-sm hover:bg-muted border-b last:border-b-0"
                  onClick={() => {
                    setSearch(item.label);
                    onSelect({ type, id: item.id }, item);
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
export function CommercialFollowup() {
  const { user } = useAuth();
  return user ? <CommercialScreen key={user.id} userId={user.id} /> : null;
}
function CurrentVersion({
  item,
  onAdopt,
}: {
  item: Opportunity;
  onAdopt: () => void;
}) {
  return (
    <div className="rounded-lg border bg-muted/30 p-3 space-y-2 text-sm">
      <p className="font-medium">Lo que está guardado ahora</p>
      <p>
        {item.name} · {COMMERCIAL_OUTCOMES[item.outcome]}
      </p>
      <p>{item.interest}</p>
      <p>{[item.email, item.phone].filter(Boolean).join(" · ")}</p>
      <p>
        {item.nextAction || "Sin próxima acción"} ·{" "}
        {item.nextOn ? formatDisplayDate(item.nextOn) : "Sin fecha"}
      </p>
      <p>Responsable: {item.ownerName || "Sin asignar"}</p>
      {item.notes && (
        <p className="whitespace-pre-wrap break-words">{item.notes}</p>
      )}
      <p className="text-xs text-muted-foreground">
        Compará estos datos con tu formulario. Tus cambios siguen escritos.
      </p>
      <Button type="button" size="sm" variant="outline" onClick={onAdopt}>
        Ya revisé: usar esta versión para guardar mis cambios
      </Button>
    </div>
  );
}
function CommercialScreen({ userId }: { userId: string }) {
  const { hasPermission } = useAuth(),
    cache = useQueryClient(),
    search = useSearch();
  const canRead = hasPermission(P.view),
    canManage = canRead && hasPermission(P.manage),
    canCreate = hasPermission(P.create) || canManage;
  const [view, setView] = useState<keyof typeof COMMERCIAL_VIEWS>("today"),
    [q, setQ] = useState(""),
    [page, setPage] = useState(0),
    [selected, setSelected] = useState<string | null>(null);
  const [form, setForm] = useState<{
      data: Draft;
      id?: string;
      version?: number;
      requestId: string;
      saved?: boolean;
    } | null>(null),
    [formLabel, setFormLabel] = useState(""),
    [sourceContact, setSourceContact] = useState("");
  const [action, setAction] = useState<{
      kind: "contact" | "close" | "reopen" | "preference";
      item: Opportunity;
      requestId: string;
      saved?: boolean;
    } | null>(null),
    [actionData, setActionData] = useState({
      notes: "",
      nextOn: "",
      nextAction: "",
      channel: "phone",
      outcome: "won",
      blocked: true,
      resultLink: null as CommercialLink | null,
    });
  const [currentVersion, setCurrentVersion] = useState<Opportunity | null>(
    null,
  );
  const [historyPage, setHistoryPage] = useState(0);
  const [notice, setNotice] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [duplicate, setDuplicate] = useState<{
      duplicateCount: number;
      noContact: boolean;
    } | null>(null);
  const pendingKey = "commercial-pending:v1:" + userId,
    alive = useRef(true),
    navigation = useRef(0),
    pendingRef = useRef<Pending[]>([]);
  const [pending, setPending] = useState<Pending[]>(() => {
    try {
      const p = JSON.parse(sessionStorage.getItem(pendingKey) || "[]");
      pendingRef.current = Array.isArray(p) ? p : [];
      return pendingRef.current;
    } catch {
      return [];
    }
  });
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const updatePending = (next: Pending[]) => {
    sessionStorage.setItem(pendingKey, JSON.stringify(next));
    pendingRef.current = next;
    if (alive.current) setPending(next);
  };
  const refresh = () => cache.invalidateQueries({ queryKey: [ROOT] });
  const agenda = useQuery<{
    items: Opportunity[];
    total: number;
    counts: Record<string, number>;
    today: string;
  }>({
    queryKey: [ROOT, "agenda", userId, view, q, page],
    queryFn: () =>
      call("/?view=" + view + "&q=" + encodeURIComponent(q) + "&page=" + page),
    enabled: canRead,
  });
  const detail = useQuery<
    Opportunity & {
      history: any[];
      historyTotal: number;
      historyPage: number;
      related: { duplicateCount: number };
    }
  >({
    queryKey: [ROOT, "detail", userId, selected, historyPage],
    queryFn: () => call("/" + selected + "?historyPage=" + historyPage),
    enabled: !!selected && canRead,
  });
  const owners = useQuery<{ id: string; label: string }[]>({
    queryKey: [ROOT, "owners", userId],
    queryFn: () => call("/owners"),
    enabled: canCreate || canManage,
  });
  const latestSource = useRef("");
  useEffect(() => {
    if (!canCreate) return;
    const params = new URLSearchParams(search),
      type = params.get("sourceType"),
      id = params.get("sourceId"),
      token = type + ":" + id;
    if (
      !id ||
      !["quote", "guest", "reservation"].includes(type || "") ||
      latestSource.current === token
    )
      return;
    latestSource.current = token;
    const epoch = ++navigation.current;
    call("/source?type=" + type + "&id=" + encodeURIComponent(id))
      .then((item) => {
        if (!alive.current || navigation.current !== epoch) return;
        setForm({
          requestId: crypto.randomUUID(),
          data: {
            ...draft(),
            source: { type: type as CommercialLink["type"], id },
            name: item.name || "",
            email: item.email || "",
            phone: item.phone || "",
            ownerId: owners.data?.some((o) => o.id === userId) ? userId : null,
          },
        });
        setFormLabel(item.label);
        setSourceContact(item.contact || "");
      })
      .catch((e) => {
        if (alive.current) setError(message(e));
      });
  }, [search, canCreate]);
  // Lost responses are only inspected by explicit user action; no write is replayed on mount.
  async function send(
    path: string,
    body: any,
    label: string,
    onSuccess?: () => void,
  ) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    const epoch = navigation.current;
    let attempt: Pending = { path, body, label };
    try {
      const sameId = pendingRef.current.find(
        (p) => p.body.requestId === body.requestId,
      );
      if (sameId && JSON.stringify(sameId.body) !== JSON.stringify(body))
        throw new Error(
          "El envío original sigue sin confirmar y conservamos sus datos. Consultá su resultado antes de guardar los cambios de este formulario.",
        );
      const existing = pendingRef.current.find(
        (p) =>
          p.path === path &&
          JSON.stringify({ ...p.body, requestId: null }) ===
            JSON.stringify({ ...body, requestId: null }),
      );
      if (existing) attempt = existing;
      else updatePending([...pendingRef.current, attempt]);
      await call(attempt.path, attempt.body);
      if (!alive.current) return;
      updatePending(
        pendingRef.current.filter(
          (p) => p.body.requestId !== attempt.body.requestId,
        ),
      );
      await refresh();
      setNotice("Guardado. La agenda y el historial quedaron actualizados.");
      if (navigation.current === epoch) onSuccess?.();
    } catch (e: any) {
      if (!alive.current) return;
      if (/^4\d\d:/.test(e.message) && !/^408:/.test(e.message)) {
        let discard = !/^409:/.test(e.message);
        if (!discard) {
          try {
            discard =
              (await call("/operations/" + attempt.body.requestId)).status ===
              "not_found";
          } catch {
            /* Leave uncertain work in the queue. */
          }
        }
        if (discard)
          updatePending(
            pendingRef.current.filter(
              (p) => p.body.requestId !== attempt.body.requestId,
            ),
          );
      }
      setError(message(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  async function consult(p: Pending) {
    setBusy(true);
    setError("");
    try {
      const r = await call("/operations/" + p.body.requestId);
      if (!alive.current) return;
      if (r.status === "completed") {
        updatePending(
          pendingRef.current.filter(
            (x) => x.body.requestId !== p.body.requestId,
          ),
        );
        await refresh();
        setNotice(
          "El envío ya estaba guardado. Recuperamos el resultado sin repetirlo.",
        );
        if (action?.requestId === p.body.requestId)
          setAction((a) =>
            a && a.requestId === p.body.requestId ? { ...a, saved: true } : a,
          );
        if (form?.requestId === p.body.requestId) {
          if (canManage) {
            const saved = await call("/" + r.result.id);
            if (alive.current)
              setForm((f) =>
                f && f.requestId === p.body.requestId
                  ? {
                      ...f,
                      id: saved.id,
                      version: saved.version,
                      requestId: crypto.randomUUID(),
                    }
                  : f,
              );
          } else
            setForm((f) =>
              f && f.requestId === p.body.requestId ? { ...f, saved: true } : f,
            );
        }
      } else
        setNotice(
          "No figura guardado. Podés reintentar el mismo envío; conserva su identidad y sus datos.",
        );
    } catch (e) {
      setError(message(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  function newForm(item?: Opportunity) {
    ++navigation.current;
    setError("");
    setCurrentVersion(null);
    setDuplicate(null);
    setSourceContact("");
    setFormLabel(item?.sourceLabel || "");
    setSelected(null);
    setForm({
      requestId: crypto.randomUUID(),
      id: item?.id,
      version: item?.version,
      data: item
        ? {
            name: item.name,
            email: item.email,
            phone: item.phone,
            interest: item.interest,
            nextAction: item.nextAction,
            nextOn: item.nextOn,
            ownerId: item.ownerId,
            notes: item.notes,
            source: item.source,
          }
        : {
            ...draft(),
            ownerId: owners.data?.some((o) => o.id === userId) ? userId : null,
          },
    });
  }
  function openAction(
    kind: NonNullable<typeof action>["kind"],
    item: Opportunity,
  ) {
    ++navigation.current;
    setError("");
    setCurrentVersion(null);
    setSelected(null);
    setAction({ kind, item, requestId: crypto.randomUUID() });
    setActionData({
      notes: "",
      nextOn: item.nextOn || "",
      nextAction: item.nextAction,
      channel: "phone",
      outcome: "won",
      blocked: !item.noContact,
      resultLink: null,
    });
  }
  async function saveForm() {
    if (!form) return;
    setError("");
    const body = {
      ...form.data,
      requestId: form.requestId,
      ...(form.id ? { expectedVersion: form.version } : {}),
    };
    const parsed = (form.id ? commercialEdit : commercialCreate).safeParse(
      body,
    );
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    if (!form.id && !duplicate) {
      setBusy(true);
      try {
        const preview = await call("/preview", body);
        setDuplicate(preview);
        if (preview.duplicateCount || preview.noContact) return;
      } catch (e) {
        setError(message(e));
        return;
      } finally {
        setBusy(false);
      }
    }
    await send(
      form.id ? "/" + form.id + "/edit" : "/",
      body,
      form.id ? "Editar seguimiento" : "Nueva consulta",
      () => {
        setForm(null);
        setDuplicate(null);
        if (form.id) {
          setHistoryPage(0);
          setSelected(form.id);
        }
      },
    );
  }
  async function saveAction() {
    if (!action) return;
    const { kind, item } = action;
    const base = {
      requestId: action.requestId,
      expectedVersion: item.version,
      kind,
      notes: actionData.notes,
    };
    const body =
      kind === "contact"
        ? {
            ...base,
            channel: actionData.channel,
            nextOn: actionData.nextOn || null,
            nextAction: actionData.nextAction,
          }
        : kind === "close"
          ? {
              ...base,
              outcome: actionData.outcome,
              resultLink: actionData.resultLink,
            }
          : kind === "preference"
            ? { ...base, blocked: actionData.blocked }
            : base;
    await send("/" + item.id + "/actions", body, activityLabels[kind], () => {
      setAction(null);
      setHistoryPage(0);
      setSelected(item.id);
    });
  }
  const counts = agenda.data?.counts || {};
  return (
    <div className="min-w-0 space-y-5" data-testid="commercial-followup">
      {hasPermission("sidebar:/presupuestos") && <Button asChild variant="outline" size="sm"><Link href="/presupuestos">Volver a Presupuestos</Link></Button>}
      <div className="rounded-2xl border bg-gradient-to-br from-sky-50 via-background to-emerald-50/50 dark:from-sky-950/30 dark:to-emerald-950/20 p-5 sm:p-7">
        <div className="flex flex-col sm:flex-row sm:items-start gap-4 justify-between">
          <div className="space-y-2">
            <span className="text-xs uppercase tracking-widest text-sky-700 dark:text-sky-300 font-semibold">
              Presupuestos · Seguimiento comercial
            </span>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
              Seguimiento comercial
            </h1>
            <p className="text-sm text-muted-foreground max-w-xl">
              Cada consulta con una próxima acción. Retomá intereses, compartí
              lo conversado y registrá el resultado.
            </p>
          </div>
          {canCreate && (
            <Button onClick={() => newForm()} className="shrink-0">
              <Plus className="mr-2 h-4 w-4" />
              Nueva consulta
            </Button>
          )}
        </div>
        {canRead && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-6">
            {[
              ["Por retomar hoy", counts.today || 0],
              ["Vencidos", counts.overdue || 0],
              ["Contactos registrados", counts.contacts || 0],
              ["Concretados", counts.won || 0],
            ].map(([label, value]) => (
              <div
                key={label}
                className="rounded-xl border bg-background/80 p-3"
              >
                <p className="text-2xl font-semibold">{value}</p>
                <p className="text-xs text-muted-foreground mt-1">{label}</p>
              </div>
            ))}
          </div>
        )}
      </div>
      {notice && (
        <p
          role="status"
          className="rounded-lg bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200 p-3 text-sm"
        >
          {notice}
        </p>
      )}
      {error && !form && !action && (
        <p role="alert" className="text-destructive border rounded-lg p-3">
          {error}
        </p>
      )}
      {!!pending.length && (
        <div className="border border-amber-300 bg-amber-50 dark:bg-amber-950/30 rounded-xl p-4 space-y-2">
          <p className="font-medium text-sm">Envíos sin confirmar</p>
          <p className="text-xs text-muted-foreground">
            Los datos siguen en esta sesión. Consultar no vuelve a enviar. Podés
            continuar con las demás consultas.
          </p>
          {pending.map((p) => (
            <div
              key={p.body.requestId}
              className="flex flex-wrap items-center gap-2 text-sm"
            >
              <span className="flex-1">
                {p.label}
                {p.body.name ? " · " + p.body.name : ""}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => consult(p)}
              >
                Consultar resultado
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => send(p.path, p.body, p.label)}
              >
                Reintentar mismo envío
              </Button>
            </div>
          ))}
        </div>
      )}
      {canRead ? (
        <>
          <div className="flex flex-col lg:flex-row gap-3 lg:items-center justify-between">
            <div
              className="flex flex-wrap gap-1.5"
              role="tablist"
              aria-label="Agenda comercial"
            >
              {Object.entries(COMMERCIAL_VIEWS).map(([k, label]) => (
                <Button
                  key={k}
                  role="tab"
                  aria-selected={view === k}
                  size="sm"
                  variant={view === k ? "default" : "outline"}
                  onClick={() => {
                    setView(k as any);
                    setPage(0);
                  }}
                >
                  {label}
                  <span className="ml-2 text-xs opacity-70">
                    {counts[k] ?? 0}
                  </span>
                </Button>
              ))}
            </div>
            <div className="relative min-w-0">
              <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
              <Input
                className="pl-9"
                aria-label="Buscar seguimiento"
                placeholder="Nombre, interés o presupuesto…"
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(0);
                }}
              />
            </div>
          </div>
          {agenda.isLoading ? (
            <p className="p-8 text-muted-foreground">Cargando agenda…</p>
          ) : agenda.error ? (
            <div role="alert" className="p-5 border rounded-xl">
              <p>{message(agenda.error)}</p>
              <Button variant="outline" onClick={() => agenda.refetch()}>
                Volver a consultar
              </Button>
            </div>
          ) : !agenda.data?.items.length ? (
            <div className="rounded-2xl border border-dashed p-10 text-center">
              <NotebookPen className="mx-auto h-9 w-9 text-sky-500 mb-3" />
              <h2 className="font-medium">
                {q
                  ? "Sin coincidencias"
                  : "No hay consultas en " +
                    COMMERCIAL_VIEWS[view].toLowerCase()}
              </h2>
              <p className="text-sm text-muted-foreground mt-2">
                {view === "today"
                  ? "Revisá también Vencidos y Sin próxima acción."
                  : "Las consultas aparecerán aquí según su próxima fecha o resultado."}
              </p>
              {canCreate && (
                <Button
                  variant="outline"
                  className="mt-4"
                  onClick={() => newForm()}
                >
                  Registrar una consulta
                </Button>
              )}
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {agenda.data.items.map((item) => (
                <Card key={item.id} className="overflow-hidden">
                  <CardContent className="p-5 space-y-4">
                    <div className="flex justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="font-semibold break-words">
                          {item.name}
                        </h2>
                        <p className="text-sm text-muted-foreground break-words mt-1">
                          {item.interest}
                        </p>
                      </div>
                      <Badge
                        variant="secondary"
                        className="self-start shrink-0"
                      >
                        {COMMERCIAL_OUTCOMES[item.outcome]}
                      </Badge>
                    </div>
                    {item.noContact && (
                      <p className="text-xs text-amber-800 dark:text-amber-200 flex gap-1 items-center">
                        <ShieldOff className="h-3.5 w-3.5" />
                        Pidió no recibir contactos comerciales
                      </p>
                    )}
                    <div className="space-y-2 text-sm">
                      <p className="flex items-center gap-2">
                        <CalendarDays className="h-4 w-4 text-muted-foreground" />
                        {item.nextOn
                          ? formatDisplayDate(item.nextOn)
                          : "Sin próxima fecha"}
                      </p>
                      {item.nextAction && (
                        <p className="rounded-lg bg-muted/50 p-2.5 break-words">
                          {item.nextAction}
                        </p>
                      )}
                      <p className="flex items-center gap-2 text-muted-foreground">
                        <UserRound className="h-4 w-4" />
                        {item.ownerName || "Sin responsable"}
                      </p>
                      {item.sourceLabel && (
                        <p className="text-xs text-muted-foreground break-words">
                          {item.sourceLabel}
                        </p>
                      )}
                    </div>
                    <Button
                      variant="outline"
                      className="w-full justify-between"
                      onClick={() => {
                        setHistoryPage(0);
                        setSelected(item.id);
                        setError("");
                      }}
                    >
                      Ver seguimiento
                      <ArrowUpRight className="h-4 w-4" />
                    </Button>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
          {(agenda.data?.total || 0) > 30 && (
            <div className="flex justify-center gap-3 items-center">
              <Button
                variant="outline"
                disabled={!page}
                onClick={() => setPage((p) => p - 1)}
              >
                Anterior
              </Button>
              <span className="text-sm">Página {page + 1}</span>
              <Button
                variant="outline"
                disabled={(page + 1) * 30 >= (agenda.data?.total || 0)}
                onClick={() => setPage((p) => p + 1)}
              >
                Siguiente
              </Button>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Los indicadores cuentan oportunidades y contactos de toda la agenda.
            No suman ventas ni modifican presupuestos, reservas o cobros.
          </p>
        </>
      ) : (
        <Card>
          <CardContent className="p-6">
            <h2 className="font-medium">
              Podés registrar una consulta para Comercial
            </h2>
            <p className="text-sm text-muted-foreground mt-2">
              Tu permiso permite cargar el interés sin abrir la cartera ni el
              historial de otras personas.
            </p>
          </CardContent>
        </Card>
      )}
      <Dialog
        open={!!selected}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      >
        <DialogContent className="max-w-2xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{detail.data?.name || "Seguimiento"}</DialogTitle>
            <DialogDescription>
              Información compartida e historial de la oportunidad.
            </DialogDescription>
          </DialogHeader>
          {detail.isLoading ? (
            <p>Cargando…</p>
          ) : detail.error ? (
            <p role="alert">{message(detail.error)}</p>
          ) : (
            detail.data && (
              <div className="space-y-5">
                <div className="rounded-xl bg-muted/40 p-4 space-y-2">
                  <p className="font-medium">{detail.data.interest}</p>
                  <p className="text-sm break-words">
                    {[detail.data.email, detail.data.phone]
                      .filter(Boolean)
                      .join(" · ") || "Contacto en el registro vinculado"}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {detail.data.sourceLabel}
                  </p>
                  <Badge variant="secondary">
                    {COMMERCIAL_OUTCOMES[detail.data.outcome]}
                  </Badge>
                  {detail.data.noContact && (
                    <p className="text-sm text-amber-800 dark:text-amber-200 font-medium">
                      Pidió no recibir contactos comerciales
                    </p>
                  )}
                </div>
                <div className="grid sm:grid-cols-2 gap-4 text-sm">
                  <div>
                    <p className="text-muted-foreground">Próxima acción</p>
                    <p>{detail.data.nextAction || "Sin acción definida"}</p>
                    <p className="mt-1 font-medium">
                      {detail.data.nextOn
                        ? formatDisplayDate(detail.data.nextOn)
                        : "Sin fecha"}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Responsable</p>
                    <p>{detail.data.ownerName || "Sin asignar"}</p>
                  </div>
                </div>
                {detail.data.notes && (
                  <p className="text-sm whitespace-pre-wrap break-words">
                    {detail.data.notes}
                  </p>
                )}
                {detail.data.resultLabel && (
                  <p className="text-sm rounded-lg border p-3">
                    Resultado vinculado: {detail.data.resultLabel}. Referencia
                    informativa; no se atribuye el importe completo.
                  </p>
                )}
                {(detail.data.related?.duplicateCount || 0) > 1 && (
                  <p className="text-xs text-amber-800 dark:text-amber-200">
                    Hay otras oportunidades abiertas para este contacto. Revisá
                    la agenda antes de volver a contactarlo.
                  </p>
                )}
                {canManage && (
                  <div className="flex flex-wrap gap-2">
                    {detail.data.outcome === "open" ? (
                      <>
                        <Button
                          disabled={detail.data.noContact}
                          onClick={() => openAction("contact", detail.data!)}
                        >
                          <MessageSquare className="mr-2 h-4 w-4" />
                          Registrar contacto
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() => newForm(detail.data!)}
                        >
                          Editar / reprogramar
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() => openAction("close", detail.data!)}
                        >
                          Cerrar seguimiento
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="outline"
                        onClick={() => openAction("reopen", detail.data!)}
                      >
                        Reabrir
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      onClick={() => openAction("preference", detail.data!)}
                    >
                      {detail.data.noContact
                        ? "Actualizar pedido de no contacto"
                        : "Registrar pedido de no contacto"}
                    </Button>
                  </div>
                )}
                <div className="space-y-3">
                  <h3 className="font-medium flex gap-2 items-center">
                    <History className="h-4 w-4" />
                    Historial compartido
                  </h3>
                  {detail.data.historyTotal > 50 && (
                    <div className="flex flex-wrap gap-2 items-center text-xs">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!historyPage}
                        onClick={() => setHistoryPage((p) => p - 1)}
                      >
                        Más recientes
                      </Button>
                      <span>Página {historyPage + 1} del historial</span>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          (historyPage + 1) * 50 >= detail.data.historyTotal
                        }
                        onClick={() => setHistoryPage((p) => p + 1)}
                      >
                        Anteriores
                      </Button>
                    </div>
                  )}
                  {detail.data.history.map((h) => (
                    <div key={h.id} className="border-l-2 pl-3 py-1 space-y-1">
                      <p className="text-sm font-medium">
                        {activityLabels[h.kind] || "Actualización"}
                        {h.detail.channel
                          ? " · " +
                            channels[h.detail.channel as keyof typeof channels]
                          : ""}
                        {h.detail.outcome
                          ? " · " +
                            COMMERCIAL_OUTCOMES[
                              h.detail
                                .outcome as keyof typeof COMMERCIAL_OUTCOMES
                            ]
                          : ""}
                        {h.kind === "preference"
                          ? h.detail.blocked
                            ? " · No contactar"
                            : " · Preferencia actualizada"
                          : ""}
                      </p>
                      {h.notes && (
                        <p className="text-sm whitespace-pre-wrap break-words">
                          {h.notes}
                        </p>
                      )}
                      {h.detail.nextAction && (
                        <p className="text-xs text-muted-foreground">
                          Próxima acción: {h.detail.nextAction}
                          {h.detail.nextOn
                            ? " · " + formatDisplayDate(h.detail.nextOn)
                            : ""}
                        </p>
                      )}
                      <p className="text-xs text-muted-foreground">
                        {h.actorName} · {formatHotelDateTime(h.createdAt)}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!form}
        onOpenChange={(open) => {
          if (!open && !busy) {
            ++navigation.current;
            setForm(null);
            setError("");
          }
        }}
      >
        <DialogContent className="max-w-2xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {form?.id ? "Editar seguimiento" : "Nueva consulta comercial"}
            </DialogTitle>
            <DialogDescription>
              Registrá el interés sin crear un huésped ni modificar la reserva o
              el presupuesto.
            </DialogDescription>
          </DialogHeader>
          {form && (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                saveForm();
              }}
            >
              <fieldset disabled={busy} className="space-y-4 min-w-0">
                <Lookup
                  value={form.data.source}
                  onSelect={(source, item) => {
                    setDuplicate(null);
                    setFormLabel(item?.label || "");
                    setSourceContact(item?.contact || "");
                    setForm((f) =>
                      f
                        ? {
                            ...f,
                            data: {
                              ...f.data,
                              source,
                              ...(item
                                ? {
                                    name: item.name || f.data.name,
                                    email: item.email || f.data.email,
                                    phone: item.phone || f.data.phone,
                                  }
                                : {}),
                            },
                          }
                        : f,
                    );
                  }}
                />
                {formLabel && (
                  <p className="text-xs text-muted-foreground break-words">
                    {formLabel}
                  </p>
                )}
                {sourceContact && (
                  <p className="text-sm bg-muted/40 p-2 rounded-lg">
                    Contacto del presupuesto: {sourceContact}
                  </p>
                )}
                <Field label="Nombre">
                  <Input
                    aria-label="Nombre"
                    value={form.data.name}
                    onChange={(e) => {
                      setDuplicate(null);
                      setForm({
                        ...form,
                        data: { ...form.data, name: e.target.value },
                      });
                    }}
                    maxLength={180}
                  />
                </Field>
                <div className="grid sm:grid-cols-2 gap-3">
                  <Field label="Correo">
                    <Input
                      type="email"
                      aria-label="Correo"
                      value={form.data.email}
                      onChange={(e) => {
                        setDuplicate(null);
                        setForm({
                          ...form,
                          data: { ...form.data, email: e.target.value },
                        });
                      }}
                    />
                  </Field>
                  <Field label="Teléfono">
                    <Input
                      aria-label="Teléfono"
                      value={form.data.phone}
                      onChange={(e) => {
                        setDuplicate(null);
                        setForm({
                          ...form,
                          data: { ...form.data, phone: e.target.value },
                        });
                      }}
                    />
                  </Field>
                </div>
                <Field label="Interés o propuesta">
                  <Input
                    aria-label="Interés o propuesta"
                    placeholder="Ej. Paquete de fin de semana para dos"
                    value={form.data.interest}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        data: { ...form.data, interest: e.target.value },
                      })
                    }
                    maxLength={240}
                  />
                </Field>
                <Field label="Próxima acción">
                  <Input
                    aria-label="Próxima acción"
                    placeholder="Ej. Retomar el presupuesto y consultar disponibilidad"
                    value={form.data.nextAction}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        data: { ...form.data, nextAction: e.target.value },
                      })
                    }
                  />
                </Field>
                <div className="grid sm:grid-cols-2 gap-3">
                  <Field label="Cuándo retomarlo">
                    <Input
                      type="date"
                      aria-label="Cuándo retomarlo"
                      value={form.data.nextOn || ""}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          data: {
                            ...form.data,
                            nextOn: e.target.value || null,
                          },
                        })
                      }
                    />
                  </Field>
                  <Field label="Responsable">
                    <select
                      aria-label="Responsable"
                      className="h-10 w-full rounded-md border bg-background px-3 text-sm"
                      value={form.data.ownerId || ""}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          data: {
                            ...form.data,
                            ownerId: e.target.value || null,
                          },
                        })
                      }
                    >
                      <option value="">Sin asignar</option>
                      {owners.data?.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <Field label="Observación (opcional)">
                  <Textarea
                    aria-label="Observación"
                    value={form.data.notes}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        data: { ...form.data, notes: e.target.value },
                      })
                    }
                    maxLength={4000}
                  />
                </Field>
                {duplicate &&
                  (duplicate.duplicateCount > 0 || duplicate.noContact) && (
                    <div
                      role="status"
                      className="border border-amber-300 bg-amber-50 dark:bg-amber-950/30 rounded-lg p-3 text-sm space-y-2"
                    >
                      {duplicate.duplicateCount > 0 && (
                        <p>
                          Ya hay {duplicate.duplicateCount} seguimiento(s)
                          abierto(s) para este contacto. Revisalos para evitar
                          contactos repetidos; podés guardar esta consulta
                          igualmente.
                        </p>
                      )}
                      {duplicate.noContact && (
                        <p>
                          Hay un pedido de no contacto. La consulta se puede
                          guardar, pero no contactar comercialmente.
                        </p>
                      )}
                    </div>
                  )}
                {pending
                  .filter((p) => p.body.requestId === form.requestId)
                  .map((p) => (
                    <div
                      key={p.body.requestId}
                      className="rounded-lg border border-amber-300 p-3 text-sm space-y-2"
                    >
                      <p>
                        Conservamos el envío original. Consultar su resultado no
                        lo vuelve a enviar.
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => consult(p)}
                      >
                        Consultar resultado del envío
                      </Button>
                    </div>
                  ))}
                {form.saved && (
                  <p role="status" className="text-sm text-emerald-800">
                    Esta consulta ya está guardada. Conservamos lo escrito para
                    que puedas revisarlo; no se creará otra.
                  </p>
                )}
                {error && (
                  <div
                    role="alert"
                    className="text-sm text-destructive whitespace-pre-wrap"
                  >
                    {error}
                    {form.id && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="ml-2"
                        onClick={async () => {
                          try {
                            const current = await call("/" + form.id);
                            setCurrentVersion(current);
                            await refresh();
                          } catch (e) {
                            setError(message(e));
                          }
                        }}
                      >
                        Consultar versión actual sin borrar lo escrito
                      </Button>
                    )}
                  </div>
                )}
                {currentVersion && (
                  <CurrentVersion
                    item={currentVersion}
                    onAdopt={() => {
                      setForm((f) =>
                        f ? { ...f, version: currentVersion.version } : f,
                      );
                      setCurrentVersion(null);
                      setError("");
                    }}
                  />
                )}
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      ++navigation.current;
                      setForm(null);
                      setError("");
                    }}
                  >
                    Cancelar
                  </Button>
                  <Button disabled={busy || form.saved} type="submit">
                    {busy ? (
                      <Loader2 className="h-4 w-4 animate-spin mr-2" />
                    ) : null}
                    {duplicate &&
                    (duplicate.duplicateCount || duplicate.noContact)
                      ? "Guardar de todos modos"
                      : form.id
                        ? "Guardar cambios"
                        : "Guardar consulta"}
                  </Button>
                </div>
              </fieldset>
            </form>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!action}
        onOpenChange={(open) => {
          if (!open && !busy) {
            ++navigation.current;
            setSelected(action?.item.id ?? null);
            setAction(null);
            setError("");
          }
        }}
      >
        <DialogContent className="max-w-lg max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {action
                ? {
                    contact: "Registrar contacto",
                    close: "Cerrar seguimiento",
                    reopen: "Reabrir seguimiento",
                    preference: "Preferencia de contacto",
                  }[action.kind]
                : ""}
            </DialogTitle>
            <DialogDescription>
              {action?.item.name} · Esto registra lo ocurrido; no envía mensajes
              ni genera cobros.
            </DialogDescription>
          </DialogHeader>
          {action && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                saveAction();
              }}
              className="space-y-4"
            >
              {action.kind === "contact" && (
                <>
                  <Field label="Medio de contacto">
                    <select
                      aria-label="Medio de contacto"
                      className="w-full h-10 rounded-md border bg-background px-3"
                      value={actionData.channel}
                      onChange={(e) =>
                        setActionData({
                          ...actionData,
                          channel: e.target.value,
                        })
                      }
                    >
                      {Object.entries(channels).map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Próxima acción">
                    <Input
                      aria-label="Próxima acción después del contacto"
                      value={actionData.nextAction}
                      onChange={(e) =>
                        setActionData({
                          ...actionData,
                          nextAction: e.target.value,
                        })
                      }
                    />
                  </Field>
                  <Field label="Próxima fecha">
                    <Input
                      aria-label="Próxima fecha"
                      type="date"
                      value={actionData.nextOn}
                      onChange={(e) =>
                        setActionData({ ...actionData, nextOn: e.target.value })
                      }
                    />
                  </Field>
                </>
              )}
              {action.kind === "close" && (
                <>
                  <Field label="Resultado">
                    <select
                      aria-label="Resultado"
                      className="w-full h-10 rounded-md border bg-background px-3"
                      value={actionData.outcome}
                      onChange={(e) =>
                        setActionData({
                          ...actionData,
                          outcome: e.target.value,
                        })
                      }
                    >
                      {Object.entries(COMMERCIAL_OUTCOMES)
                        .filter(([k]) => k !== "open")
                        .map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                    </select>
                  </Field>
                  <Lookup
                    label="Reserva o presupuesto obtenido"
                    value={actionData.resultLink}
                    onSelect={(resultLink) =>
                      setActionData({ ...actionData, resultLink })
                    }
                  />
                  <p className="text-xs text-muted-foreground">
                    El vínculo sirve de referencia. No atribuye el precio total
                    ni modifica el registro original.
                  </p>
                </>
              )}
              {action.kind === "preference" && (
                <label className="flex items-center gap-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 p-3 text-sm">
                  <input
                    type="checkbox"
                    checked={actionData.blocked}
                    onChange={(e) =>
                      setActionData({
                        ...actionData,
                        blocked: e.target.checked,
                      })
                    }
                  />
                  Pidió no recibir contactos comerciales
                </label>
              )}
              <Field
                label={
                  action.kind === "contact"
                    ? "Qué se conversó"
                    : "Motivo u observación"
                }
              >
                <Textarea
                  aria-label="Detalle de la acción"
                  value={actionData.notes}
                  onChange={(e) =>
                    setActionData({ ...actionData, notes: e.target.value })
                  }
                  maxLength={4000}
                />
              </Field>
              {pending
                .filter((p) => p.body.requestId === action.requestId)
                .map((p) => (
                  <div
                    key={p.body.requestId}
                    className="rounded-lg border border-amber-300 p-3 text-sm"
                  >
                    <p>Conservamos el envío original.</p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => consult(p)}
                    >
                      Consultar resultado del envío
                    </Button>
                  </div>
                ))}
              {action.saved && (
                <p role="status" className="text-sm text-emerald-800">
                  El envío ya está guardado. Lo escrito sigue disponible para
                  revisión; no se registrará otra vez.
                </p>
              )}
              {error && (
                <div role="alert" className="text-destructive text-sm">
                  {error}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      const current = await call("/" + action.item.id);
                      setCurrentVersion(current);
                      await refresh();
                    }}
                  >
                    Consultar versión actual sin borrar lo escrito
                  </Button>
                </div>
              )}
              {currentVersion && (
                <CurrentVersion
                  item={currentVersion}
                  onAdopt={() => {
                    setAction((a) => (a ? { ...a, item: currentVersion } : a));
                    setCurrentVersion(null);
                    setError("");
                  }}
                />
              )}
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    ++navigation.current;
                    setSelected(action.item.id);
                    setAction(null);
                    setError("");
                  }}
                >
                  Cancelar
                </Button>
                <Button disabled={busy || action.saved} type="submit">
                  {busy ? "Guardando…" : "Guardar"}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
