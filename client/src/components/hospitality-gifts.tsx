import React, { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Gift,
  PackagePlus,
  CalendarPlus,
  Send,
  Search,
  RefreshCw,
  Archive,
  CalendarDays,
  MapPin,
} from "lucide-react";
import { useAuth } from "@/App";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { getArgentinaToday } from "@/lib/date-utils";
import { formatDisplayDate } from "@shared/date-display";
import { formatHotelDateTime } from "@/lib/hotelTime";
import {
  GIFT_OCCASIONS,
  HOSPITALITY_GIFTS_PERMISSION,
  HOSPITALITY_GIFTS_ROOT as ROOT,
  type HospitalityGift,
  type HospitalityGiftPlan,
  type HospitalityGiftRecord,
} from "@shared/hospitalityGifts";
type Modal = {
  kind:
    | "acquisition"
    | "plan"
    | "delivery"
    | "confirm"
    | "edit"
    | "edit-catalog"
    | "cancel-plan"
    | "void";
  giftId?: string;
  gift?: HospitalityGift;
  plan?: HospitalityGiftPlan;
  record?: HospitalityGiftRecord;
};
type Attempt = { requestId: string };
type Write = { path: string; body: any };
type Page<T> = { items: T[]; total: number; page: number };
export async function giftRequest(path: string, body?: unknown) {
  const r = await fetch(ROOT + path, {
    credentials: "include",
    signal: AbortSignal.timeout(20000),
    ...(body !== undefined
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  const data = await r
    .json()
    .catch(() => ({ message: "No se pudo interpretar la respuesta" }));
  if (!r.ok)
    throw Object.assign(
      new Error(
        data.message || data.error || "No se pudo completar el registro",
      ),
      { status: r.status },
    );
  return data;
}
const number = (v: string | number) =>
  Number(v).toLocaleString("es-AR", { maximumFractionDigits: 3 });
const money = (v: string) =>
  Number(v).toLocaleString("es-AR", { style: "currency", currency: "ARS" });
const inputClass =
  "h-10 w-full min-w-0 rounded-lg border bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:[color-scheme:dark]";
function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block min-w-0 space-y-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {children}
    </label>
  );
}
function Problem({ error }: { error: unknown }) {
  return error ? (
    <p
      role="alert"
      className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
    >
      {(error as Error).message}
    </p>
  ) : null;
}
function Pager({
  page,
  total,
  onChange,
}: {
  page: number;
  total: number;
  onChange: (n: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4 text-xs text-muted-foreground">
      <span>
        {total} registros · página {page}
      </span>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={page === 1}
          onClick={() => onChange(page - 1)}
        >
          Anterior
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={page * 25 >= total}
          onClick={() => onChange(page + 1)}
        >
          Siguiente
        </Button>
      </div>
    </div>
  );
}
type Option = { id: string; label: string; unit?: string };
function Lookup({
  type,
  label,
  onSelect,
  userId,
}: {
  type: string;
  label: string;
  onSelect: (o: Option | null) => void;
  userId: string;
}) {
  const [q, setQ] = useState(""),
    [term, setTerm] = useState(""),
    [chosen, setChosen] = useState<Option | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setTerm(q), 250);
    return () => clearTimeout(t);
  }, [q]);
  const enabled = type === "warehouse" || term.trim().length >= 2;
  const options = useQuery<Option[]>({
    queryKey: [ROOT, userId, "lookup", type, term],
    queryFn: () =>
      giftRequest("/lookup?type=" + type + "&q=" + encodeURIComponent(term)),
    enabled,
    refetchOnWindowFocus: false,
  });
  return (
    <div className="min-w-0 space-y-2">
      <Field label={label}>
        <Input
          value={q}
          placeholder={
            type === "warehouse"
              ? "Buscar depósito"
              : "Escribí al menos dos letras"
          }
          onChange={(e) => setQ(e.target.value)}
        />
      </Field>
      {chosen && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-blue-50 p-2 text-xs text-blue-900 dark:bg-blue-950 dark:text-blue-100">
          <span className="break-words">{chosen.label}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={"Quitar " + label}
            onClick={() => {
              setChosen(null);
              onSelect(null);
            }}
          >
            Quitar
          </Button>
        </div>
      )}
      <Problem error={options.error} />
      {enabled && options.isFetching && (
        <p role="status" className="text-xs text-muted-foreground">
          Buscando…
        </p>
      )}
      {enabled && options.data && (
        <div
          className="max-h-40 space-y-1 overflow-y-auto rounded-lg border p-1"
          aria-label={"Resultados: " + label}
        >
          {!options.data.length && (
            <p className="p-2 text-xs text-muted-foreground">
              Sin coincidencias. Podés cambiar la búsqueda.
            </p>
          )}
          {options.data.map((o) => (
            <button
              key={o.id}
              type="button"
              className="block w-full break-words rounded-md p-2 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => {
                setChosen(o);
                onSelect(o);
              }}
            >
              {o.label}
              {o.unit ? " · " + o.unit : ""}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
export function GiftEntryForm({
  modal,
  catalog,
  userId,
  userName,
  locked,
  saving,
  onSubmit,
  onClose,
}: {
  modal: Modal;
  catalog: HospitalityGift[];
  userId: string;
  userName: string;
  locked: boolean;
  saving: boolean;
  onSubmit: (w: Write) => void;
  onClose: () => void;
}) {
  const p = modal.plan,
    record = modal.record,
    today = getArgentinaToday();
  const [giftId, setGiftId] = useState(
      modal.giftId || p?.giftId || catalog[0]?.id || "new",
    ),
    [name, setName] = useState(modal.gift?.name || ""),
    [location, setLocation] = useState(modal.gift?.location || "");
  const [item, setItem] = useState<Option | null>(null),
    [warehouse, setWarehouse] = useState<Option | null>(null);
  const [quantity, setQuantity] = useState(
    modal.kind === "confirm" && p
      ? String(
          (Math.round(Number(p.quantity) * 1000) -
            Math.round(Number(p.deliveredQuantity) * 1000)) /
            1000,
        )
      : modal.kind === "edit" && p
        ? p.quantity
        : "1",
  );
  const [date, setDate] = useState(modal.kind === "edit" && p ? p.date : today),
    [recipient, setRecipient] = useState(p?.recipient || ""),
    [guestId, setGuestId] = useState<string | null>(p?.guestId || null);
  const [occasion, setOccasion] = useState(p?.occasion || "hospitality"),
    [linkType, setLinkType] = useState(p?.link?.type || ""),
    [linkId, setLinkId] = useState<string | null>(p?.link?.id || null);
  const [notes, setNotes] = useState(p?.notes || ""),
    [provenance, setProvenance] = useState(""),
    [cost, setCost] = useState(""),
    [reference, setReference] = useState(""),
    [mode, setMode] = useState("receipt"),
    [deliveredBy, setDeliveredBy] = useState(userName),
    [reason, setReason] = useState(""),
    [error, setError] = useState<Error | null>(null);
  const cancellation = modal.kind === "cancel-plan" || modal.kind === "void",
    acquisition = modal.kind === "acquisition",
    confirmation = modal.kind === "confirm",
    isPlan = modal.kind === "plan" || modal.kind === "edit";
  const selected = catalog.find((g) => g.id === giftId),
    unit =
      confirmation && p
        ? p.unit
        : giftId === "new"
          ? item?.unit || "unidad"
          : selected?.unit || p?.unit || "unidad";
  return (
    <form
      aria-label="Registro de presente"
      className="min-w-0 space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (locked || saving) return;
        setError(null);
        if (modal.kind === "edit-catalog")
          return onSubmit({
            path: "/catalog/" + modal.gift!.id + "/edit",
            body: {
              expectedVersion: modal.gift!.version,
              name,
              location,
              reason,
            },
          });
        if (!cancellation && !confirmation && linkType && !linkId) {
          setError(
            Error("Elegí un resultado para vincularlo o dejá Sin vínculo"),
          );
          return;
        }
        if (
          acquisition &&
          mode === "existing" &&
          giftId === "new" &&
          (!item || !warehouse)
        ) {
          setError(
            Error(
              "Para usar existencias ya ingresadas, elegí el artículo y su depósito",
            ),
          );
          return;
        }
        const present =
          giftId === "new"
            ? {
                name,
                location,
                inventoryItemId: item?.id || null,
                warehouseId: warehouse?.id || null,
              }
            : { id: giftId };
        const base = { present, quantity: Number(quantity), unit, date };
        const target = {
          recipient,
          guestId,
          occasion,
          link: linkType && linkId ? { type: linkType, id: linkId } : null,
          notes,
        };
        if (modal.kind === "cancel-plan")
          return onSubmit({
            path: "/plans/" + p!.id + "/cancel",
            body: { expectedVersion: p!.version, reason },
          });
        if (modal.kind === "void")
          return onSubmit({
            path: "/records/" + record!.id + "/void",
            body: { expectedVersion: record!.version, reason },
          });
        if (confirmation)
          return onSubmit({
            path: "/plans/" + p!.id + "/confirm",
            body: {
              expectedVersion: p!.version,
              quantity: Number(quantity),
              date,
              deliveredBy,
            },
          });
        if (acquisition)
          return onSubmit({
            path: "/acquisitions",
            body: {
              ...base,
              mode,
              provenance,
              totalCost: cost === "" ? null : Number(cost),
              reference,
              notes,
            },
          });
        if (modal.kind === "edit")
          return onSubmit({
            path: "/plans/" + p!.id + "/edit",
            body: { ...base, ...target, expectedVersion: p!.version, reason },
          });
        onSubmit({
          path: isPlan ? "/plans" : "/deliveries",
          body: { ...base, ...target, ...(!isPlan ? { deliveredBy } : {}) },
        });
      }}
    >
      <fieldset disabled={locked || saving} className="min-w-0 space-y-5">
        {modal.kind === "edit-catalog" ? (
          <div className="space-y-4">
            <Field label="Nombre en Hospitalidad">
              <Input
                required
                maxLength={180}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field label="Ubicación (opcional)">
              <Input
                maxLength={180}
                value={location}
                onChange={(e) => setLocation(e.target.value)}
              />
            </Field>
            <Field label="Motivo de la corrección">
              <Textarea
                required
                minLength={3}
                maxLength={1000}
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
            <p className="text-xs leading-5 text-muted-foreground">
              No cambia las cantidades, el artículo de Inventario ni los nombres
              guardados en entregas anteriores.
            </p>
          </div>
        ) : cancellation ? (
          <div className="space-y-4">
            <p className="rounded-xl bg-muted/40 p-3 text-sm">
              {p
                ? p.giftName + " · " + p.recipient
                : record!.giftName +
                  " · " +
                  number(record!.quantity) +
                  " " +
                  record!.unit}
            </p>
            <p className="text-sm leading-6 text-muted-foreground">
              {p
                ? "Se cancelará lo que queda pendiente. Las entregas ya realizadas se conservan."
                : "El registro permanecerá en el historial con su motivo. Si había descontado o agregado existencias, se revertirá ese movimiento."}
            </p>
            <Field label="Motivo de la corrección">
              <Textarea
                required
                minLength={3}
                maxLength={1000}
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
          </div>
        ) : (
          <>
            {confirmation ? (
              <div className="rounded-xl bg-blue-50 p-4 text-sm leading-6 text-blue-950 dark:bg-blue-950/40 dark:text-blue-100">
                <strong>{p!.giftName}</strong>
                <p>
                  Para {p!.recipient} · {GIFT_OCCASIONS[p!.occasion]}
                </p>
                <p>
                  Programado: {formatDisplayDate(p!.date)} · entregado:{" "}
                  {number(p!.deliveredQuantity)} de {number(p!.quantity)}{" "}
                  {p!.unit}
                </p>
              </div>
            ) : (
              <>
                <Field label="Presente">
                  <select
                    className={inputClass}
                    value={giftId}
                    onChange={(e) => setGiftId(e.target.value)}
                  >
                    {catalog.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} · {number(g.stock)} {g.unit}
                        {g.active ? "" : " · inactivo"}
                      </option>
                    ))}
                    <option value="new">+ Nuevo presente</option>
                  </select>
                </Field>
                {giftId === "new" && (
                  <div className="space-y-4 rounded-xl border bg-muted/20 p-4">
                    <Field label="Nombre del presente">
                      <Input
                        required
                        maxLength={180}
                        placeholder="Ej. Caja de bombones"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </Field>
                    <Field label="Ubicación (opcional)">
                      <Input
                        maxLength={180}
                        placeholder="Ej. Armario de Comercial"
                        value={location}
                        onChange={(e) => setLocation(e.target.value)}
                      />
                    </Field>
                    <details
                      open={acquisition && mode === "existing"}
                      className="space-y-3"
                    >
                      <summary className="cursor-pointer text-sm font-medium">
                        Vincular con un artículo de Inventario (opcional)
                      </summary>
                      <div className="space-y-4 pt-3">
                        <p className="text-xs leading-5 text-muted-foreground">
                          Si ya existe en Inventario, elegí ese artículo y el
                          depósito donde se encuentra.
                        </p>
                        <Lookup
                          type="inventory-item"
                          label="Artículo de Inventario"
                          userId={userId}
                          onSelect={setItem}
                        />
                        <Lookup
                          type="warehouse"
                          label="Depósito"
                          userId={userId}
                          onSelect={setWarehouse}
                        />
                      </div>
                    </details>
                  </div>
                )}
              </>
            )}
            <div className="grid min-w-0 gap-4 min-[420px]:grid-cols-2">
              <Field
                label={
                  confirmation
                    ? "Cantidad que se entrega (" + unit + ")"
                    : "Cantidad (" + unit + ")"
                }
              >
                <Input
                  type="number"
                  required
                  min="0.001"
                  max="9999999"
                  step="0.001"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                />
              </Field>
              <Field label={isPlan ? "Fecha prevista" : "Fecha real"}>
                <input
                  className={inputClass}
                  type="date"
                  required
                  min="2000-01-01"
                  max={isPlan ? "2099-12-31" : today}
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </Field>
            </div>
            {isPlan && (
              <p className="rounded-lg bg-blue-50 p-3 text-xs leading-5 text-blue-900 dark:bg-blue-950/30 dark:text-blue-200">
                Programar no reserva ni descuenta existencias. Se descontarán al
                confirmar la entrega real.
              </p>
            )}
            {acquisition ? (
              <>
                <Field label="Cómo se incorpora">
                  <select
                    className={inputClass}
                    value={mode}
                    onChange={(e) => setMode(e.target.value)}
                  >
                    <option value="receipt">
                      Nuevo ingreso: sumar a las existencias
                    </option>
                    <option value="existing">
                      Ya está ingresado en Inventario: solo dejar constancia
                    </option>
                  </select>
                </Field>
                <p className="text-xs leading-5 text-muted-foreground">
                  {mode === "receipt"
                    ? "Usá nuevo ingreso cuando estas unidades todavía no se hayan registrado en Inventario."
                    : "Este registro no suma unidades. Lo disponible se toma del artículo y depósito vinculados."}
                </p>
                <Field label="Proveedor o procedencia (opcional)">
                  <Input
                    maxLength={200}
                    value={provenance}
                    onChange={(e) => setProvenance(e.target.value)}
                    placeholder="Comprado, recibido sin costo…"
                  />
                </Field>
                <div className="grid min-w-0 gap-4 min-[420px]:grid-cols-2">
                  <Field label="Importe total informativo (opcional)">
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      max="999999999"
                      value={cost}
                      onChange={(e) => setCost(e.target.value)}
                    />
                  </Field>
                  <Field label="Comprobante o referencia (opcional)">
                    <Input
                      maxLength={200}
                      value={reference}
                      onChange={(e) => setReference(e.target.value)}
                    />
                  </Field>
                </div>
                <p className="text-xs leading-5 text-muted-foreground">
                  No genera gastos ni movimientos de Caja. La compra se registra
                  por el circuito habitual de Administración.
                </p>
              </>
            ) : !confirmation ? (
              <>
                <Field label="Destinatario">
                  <Input
                    required
                    maxLength={200}
                    value={recipient}
                    placeholder="Nombre de la persona, esté alojada o no"
                    onChange={(e) => {
                      setRecipient(e.target.value);
                      setGuestId(null);
                    }}
                  />
                </Field>
                <details className="space-y-3">
                  <summary className="cursor-pointer text-sm text-muted-foreground">
                    Elegir un huésped registrado (opcional)
                  </summary>
                  <div className="pt-3">
                    <Lookup
                      type="guest"
                      label="Buscar huésped"
                      userId={userId}
                      onSelect={(o) => {
                        setGuestId(o?.id || null);
                        if (o) setRecipient(o.label);
                      }}
                    />
                  </div>
                </details>
                <Field label="Motivo">
                  <select
                    className={inputClass}
                    value={occasion}
                    onChange={(e) =>
                      setOccasion(e.target.value as keyof typeof GIFT_OCCASIONS)
                    }
                  >
                    {Object.entries(GIFT_OCCASIONS).map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </Field>
                <details className="space-y-3">
                  <summary className="cursor-pointer text-sm text-muted-foreground">
                    Relacionar con una reserva, habitación, empresa o grupo
                    (opcional)
                  </summary>
                  <div className="space-y-3 pt-3">
                    <Field label="Relacionar con">
                      <select
                        className={inputClass}
                        value={linkType}
                        onChange={(e) => {
                          setLinkType(e.target.value as typeof linkType);
                          setLinkId(null);
                        }}
                      >
                        <option value="">Sin vínculo</option>
                        <option value="reservation">Reserva</option>
                        <option value="room">Habitación</option>
                        <option value="company">Empresa</option>
                        <option value="group">Grupo</option>
                      </select>
                    </Field>
                    {p?.linkLabel && linkId === p.link?.id && (
                      <p className="text-xs text-muted-foreground">
                        Vínculo actual: {p.linkLabel}
                      </p>
                    )}
                    {linkType && (
                      <Lookup
                        key={linkType}
                        type={linkType}
                        label="Buscar vínculo"
                        userId={userId}
                        onSelect={(o) => setLinkId(o?.id || null)}
                      />
                    )}
                  </div>
                </details>
              </>
            ) : null}
            {!isPlan && !acquisition && (
              <Field label="Entregó">
                <Input
                  maxLength={180}
                  value={deliveredBy}
                  onChange={(e) => setDeliveredBy(e.target.value)}
                  placeholder={userName}
                />
              </Field>
            )}
            {!confirmation && (
              <Field label="Observaciones (opcional)">
                <Textarea
                  maxLength={2000}
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </Field>
            )}
            {modal.kind === "edit" && (
              <Field label="Motivo de la corrección">
                <Textarea
                  required
                  minLength={3}
                  maxLength={1000}
                  rows={2}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </Field>
            )}
          </>
        )}
        <Problem error={error} />
        <Button type="submit" className="w-full rounded-xl">
          {saving
            ? "Guardando…"
            : modal.kind === "edit-catalog"
              ? "Guardar corrección"
              : cancellation
                ? "Guardar anulación"
                : confirmation
                  ? "Confirmar entrega real"
                  : modal.kind === "edit"
                    ? "Guardar corrección"
                    : isPlan
                      ? "Programar entrega"
                      : acquisition
                        ? "Registrar adquisición"
                        : "Registrar entrega"}
        </Button>
      </fieldset>
      <Button
        type="button"
        variant="outline"
        className="w-full rounded-xl"
        disabled={saving}
        onClick={onClose}
      >
        {locked ? "Cerrar y conservar el envío pendiente" : "Cancelar"}
      </Button>
    </form>
  );
}
function ChangeHistory({ id, userId }: { id: string; userId: string }) {
  const q = useQuery<any[]>({
    queryKey: [ROOT, userId, "events", id],
    queryFn: () => giftRequest("/events/" + id),
    refetchOnWindowFocus: false,
  });
  return (
    <div className="space-y-4">
      <Problem error={q.error} />
      {q.isPending && <p role="status">Consultando cambios…</p>}
      {q.data?.map((e) => (
        <article key={e.id} className="space-y-2 rounded-xl border p-3 text-sm">
          <p className="font-medium">{e.action}</p>
          <p className="text-xs text-muted-foreground">
            {e.actorName} · {formatHotelDateTime(e.createdAt)}
          </p>
          {e.details?.input?.reason && <p>{e.details.input.reason}</p>}
          {e.details?.result?.previous && (
            <dl className="space-y-1 text-xs">
              {(
                [
                  ["date", "Fecha"],
                  ["recipient", "Destinatario"],
                  ["quantity", "Cantidad"],
                  ["notes", "Observaciones"],
                ] as const
              )
                .filter(
                  ([k]) => e.details.result.previous[k] !== e.details.result[k],
                )
                .map(([k, label]) => (
                  <div key={k} className="break-words">
                    <dt className="font-medium">{label}</dt>
                    <dd>
                      {String(e.details.result.previous[k] || "—")} →{" "}
                      {String(e.details.result[k] || "—")}
                    </dd>
                  </div>
                ))}
            </dl>
          )}
        </article>
      ))}
    </div>
  );
}
const titles: Record<Modal["kind"], string> = {
  acquisition: "Registrar adquisición",
  plan: "Programar entrega",
  delivery: "Registrar entrega",
  confirm: "Confirmar entrega programada",
  edit: "Corregir programación",
  "edit-catalog": "Editar presente",
  "cancel-plan": "Cancelar programación",
  void: "Anular registro",
};
export function HospitalityGifts() {
  const { user, hasPermission } = useAuth();
  if (!user || !hasPermission(HOSPITALITY_GIFTS_PERMISSION))
    return (
      <p className="p-4">
        No tenés permiso para consultar presentes de Hospitalidad.
      </p>
    );
  return <HospitalityGiftsWorkspace key={user.id} />;
}
function HospitalityGiftsWorkspace() {
  const { user, hasPermission } = useAuth(),
    allowed = !!user && hasPermission(HOSPITALITY_GIFTS_PERMISSION),
    qc = useQueryClient(),
    userId = user?.id || "",
    key = "hospitality-gifts-attempt:" + userId;
  const [view, setView] = useState<"available" | "pending" | "history">(
      "available",
    ),
    [search, setSearch] = useState(""),
    [page, setPage] = useState(1),
    [kind, setKind] = useState("all"),
    [from, setFrom] = useState(""),
    [to, setTo] = useState("");
  const [modal, setModal] = useState<Modal | null>(null),
    [changes, setChanges] = useState<string | null>(null),
    [error, setError] = useState<Error | null>(null),
    [message, setMessage] = useState(""),
    [saving, setSaving] = useState(false);
  const [attempt, setAttemptState] = useState<Attempt | null>(() => {
      try {
        return JSON.parse(sessionStorage.getItem(key) || "null");
      } catch {
        return null;
      }
    }),
    attemptRef = useRef(attempt),
    bodyRef = useRef<Write | null>(null);
  const queryKey = [ROOT, userId];
  const catalog = useQuery<HospitalityGift[]>({
    queryKey: [...queryKey, "catalog"],
    queryFn: () => giftRequest("/catalog"),
    enabled: allowed,
    refetchOnWindowFocus: false,
  });
  const plans = useQuery<Page<HospitalityGiftPlan>>({
    queryKey: [
      ...queryKey,
      "plans",
      view === "pending" ? page : 1,
      view === "pending" ? search : "",
    ],
    queryFn: () =>
      giftRequest(
        "/plans?page=" +
          (view === "pending" ? page : 1) +
          "&q=" +
          encodeURIComponent(view === "pending" ? search : ""),
      ),
    enabled: allowed,
    refetchOnWindowFocus: false,
  });
  const history = useQuery<Page<HospitalityGiftRecord | HospitalityGiftPlan>>({
    queryKey: [...queryKey, "history", page, search, kind, from, to],
    queryFn: () =>
      giftRequest(
        "/history?page=" +
          page +
          "&kind=" +
          kind +
          "&q=" +
          encodeURIComponent(search) +
          (from ? "&from=" + from : "") +
          (to ? "&to=" + to : ""),
      ),
    enabled: allowed && view === "history",
    refetchOnWindowFocus: false,
  });
  useEffect(
    () => () => {
      qc.removeQueries({ queryKey: [ROOT, userId] });
    },
    [qc, userId],
  );
  const refresh = () => qc.invalidateQueries({ queryKey });
  const remember = (v: Attempt | null, expected?: string) => {
    attemptRef.current = v;
    setAttemptState(v);
    try {
      if (v) sessionStorage.setItem(key, JSON.stringify(v));
      else if (
        !expected ||
        JSON.parse(sessionStorage.getItem(key) || "null")?.requestId ===
          expected
      )
        sessionStorage.removeItem(key);
    } catch {}
  };
  const done = (a: Attempt, result: any) => {
    if (attemptRef.current?.requestId !== a.requestId) return;
    remember(null, a.requestId);
    bodyRef.current = null;
    setModal(null);
    setError(null);
    setMessage(
      result.abandoned
        ? "Envío cancelado. No se creó un registro."
        : result.stockStatus === "pending"
          ? "Entrega registrada. Sus existencias necesitan revisión; no vuelvas a cargar la entrega."
          : "Registro guardado.",
    );
    void refresh();
  };
  const check = async (a: Attempt) => {
    setSaving(true);
    setError(null);
    try {
      done(a, await giftRequest("/operations/" + a.requestId));
    } catch (e) {
      setError(e as Error);
    } finally {
      setSaving(false);
    }
  };
  // Recovery reads a result; it never automatically replays a stock operation.
  useEffect(() => {
    if (allowed && attemptRef.current) void check(attemptRef.current);
  }, [allowed, userId]);
  const send = async (write: Write, a: Attempt) => {
    setSaving(true);
    setError(null);
    try {
      done(
        a,
        await giftRequest(write.path, {
          ...write.body,
          requestId: a.requestId,
        }),
      );
    } catch (e: any) {
      if (attemptRef.current?.requestId !== a.requestId) return;
      if ([400, 404].includes(e.status)) {
        remember(null, a.requestId);
        bodyRef.current = null;
      } else if (e.status === 409) {
        try {
          done(a, await giftRequest("/operations/" + a.requestId));
          return;
        } catch (checkError: any) {
          if (checkError.status === 404) {
            remember(null, a.requestId);
            bodyRef.current = null;
          }
        }
      }
      setError(e);
    } finally {
      setSaving(false);
    }
  };
  const submit = (w: Write) => {
    if (attemptRef.current || saving) return;
    const a = { requestId: crypto.randomUUID() };
    bodyRef.current = w;
    remember(a);
    void send(w, a);
  };
  const abandon = async () => {
    const a = attemptRef.current;
    if (!a) return;
    setSaving(true);
    setError(null);
    try {
      done(a, await giftRequest("/operations/" + a.requestId + "/abandon", {}));
    } catch (e) {
      setError(e as Error);
    } finally {
      setSaving(false);
    }
  };
  const openModal = (value: Modal) => {
    setError(null);
    setModal(value);
  };
  const reloadCurrent = async () => {
    if (!modal) return;
    setSaving(true);
    try {
      if (modal.plan)
        setModal({
          ...modal,
          plan: await giftRequest("/plans/" + modal.plan.id),
        });
      else if (modal.record)
        setModal({
          ...modal,
          record: await giftRequest("/records/" + modal.record.id),
        });
      else if (modal.gift) {
        const data = await giftRequest("/catalog");
        setModal({
          ...modal,
          gift:
            data.find((g: HospitalityGift) => g.id === modal.gift!.id) ||
            modal.gift,
        });
      }
      setError(null);
      await refresh();
    } catch (e) {
      setError(e as Error);
    } finally {
      setSaving(false);
    }
  };
  const simple = async (path: string) => {
    if (attemptRef.current || saving) return;
    const a = { requestId: crypto.randomUUID() },
      w = { path, body: {} };
    bodyRef.current = w;
    remember(a);
    await send(w, a);
  };
  if (!allowed)
    return (
      <p className="p-4">
        No tenés permiso para consultar presentes de Hospitalidad.
      </p>
    );
  const gifts = catalog.data || [],
    today = getArgentinaToday(),
    shown = gifts.filter((g) =>
      (g.name + " " + g.location)
        .toLocaleLowerCase("es")
        .includes(search.toLocaleLowerCase("es")),
    );
  const planCard = (p: HospitalityGiftPlan, showActions = true) => (
    <article
      key={p.id}
      className="min-w-0 space-y-3 rounded-2xl border bg-background p-4 shadow-sm sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="break-words font-semibold">{p.giftName}</h4>
          <p className="mt-1 break-words text-sm">Para {p.recipient}</p>
        </div>
        <span
          className={
            "rounded-full px-2.5 py-1 text-xs " +
            (p.cancelledAt
              ? "bg-muted text-muted-foreground"
              : p.date < today
                ? "bg-amber-50 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
                : "bg-blue-50 text-blue-900 dark:bg-blue-950/40 dark:text-blue-200")
          }
        >
          {p.cancelledAt
            ? "Cancelada"
            : Number(p.deliveredQuantity) >= Number(p.quantity)
              ? "Entregada"
              : p.date < today
                ? "Fecha pasada"
                : p.date === today
                  ? "Para hoy"
                  : "Programada"}
        </span>
      </div>
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <span>{formatDisplayDate(p.date)}</span>
        <span>
          {number(p.deliveredQuantity)} de {number(p.quantity)} {p.unit}{" "}
          entregadas
        </span>
      </p>
      <p className="text-xs text-muted-foreground">
        {GIFT_OCCASIONS[p.occasion]}
        {p.linkLabel ? " · " + p.linkLabel : ""}
      </p>
      {p.notes && (
        <p className="whitespace-pre-wrap break-words text-sm">{p.notes}</p>
      )}
      {p.cancelledAt && (
        <p className="rounded-lg bg-muted/50 p-3 text-xs">
          Canceló {p.cancelledByName}: {p.cancelReason}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Programó {p.createdByName} · {formatHotelDateTime(p.createdAt)}
      </p>
      <div className="flex flex-wrap gap-2">
        {showActions && !p.cancelledAt && (
          <>
            <Button
              size="sm"
              className="rounded-lg"
              disabled={!!attempt || saving}
              onClick={() => openModal({ kind: "confirm", plan: p })}
            >
              <Send aria-hidden="true" className="mr-1.5 h-3.5 w-3.5" />
              Registrar entrega
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!!attempt || saving}
              onClick={() => openModal({ kind: "edit", plan: p })}
            >
              Corregir
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!!attempt || saving}
              onClick={() => openModal({ kind: "cancel-plan", plan: p })}
            >
              Cancelar programación
            </Button>
          </>
        )}
        <Button size="sm" variant="ghost" onClick={() => setChanges(p.id)}>
          Ver cambios
        </Button>
      </div>
    </article>
  );
  return (
    <div className="min-w-0 space-y-5" aria-label="Presentes de Hospitalidad">
      <header className="space-y-5 rounded-2xl bg-[#17324d] p-5 text-white sm:p-6">
        <div className="flex items-start gap-4">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-white/15 bg-white/10 text-amber-200">
            <Gift aria-hidden="true" className="h-6 w-6" />
          </span>
          <div>
            <p className="text-[10px] uppercase tracking-[0.18em] text-blue-200">
              Atenciones de cortesía
            </p>
            <h2 className="mt-1 text-2xl font-semibold tracking-tight">
              Presentes de Hospitalidad
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-blue-100">
              Lo que hay, lo que está previsto y cada detalle entregado.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            className="min-h-10 gap-2 rounded-lg"
            disabled={!!attempt || saving}
            onClick={() => openModal({ kind: "acquisition" })}
          >
            <PackagePlus aria-hidden="true" className="h-4 w-4" />
            Registrar adquisición
          </Button>
          <Button
            variant="secondary"
            className="min-h-10 gap-2 rounded-lg"
            disabled={!!attempt || saving}
            onClick={() => openModal({ kind: "plan" })}
          >
            <CalendarPlus aria-hidden="true" className="h-4 w-4" />
            Programar entrega
          </Button>
          <Button
            variant="secondary"
            className="min-h-10 gap-2 rounded-lg"
            disabled={!!attempt || saving}
            onClick={() => openModal({ kind: "delivery" })}
          >
            <Send aria-hidden="true" className="h-4 w-4" />
            Registrar entrega
          </Button>
        </div>
      </header>
      {message && (
        <p
          role="status"
          className="rounded-xl border border-blue-100 bg-blue-50 p-3 text-sm text-blue-950 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-100"
        >
          {message}
        </p>
      )}
      <Problem error={error} />
      {attempt && (
        <section className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-950 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-100">
          <p className="text-sm">
            Hay un envío sin confirmar. Consultá su resultado para evitar
            registrar o descontar dos veces.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={() => void check(attempt)}
            >
              Comprobar guardado
            </Button>
            {bodyRef.current && (
              <Button
                size="sm"
                variant="outline"
                disabled={saving}
                onClick={() => void send(bodyRef.current!, attempt)}
              >
                Reintentar el mismo envío
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={saving}
              onClick={() => void abandon()}
            >
              Cancelar envío pendiente
            </Button>
          </div>
        </section>
      )}
      <dl className="grid gap-3 min-[480px]:grid-cols-3">
        {[
          ["Tipos de presentes", gifts.length],
          ["Programaciones pendientes", plans.data?.total ?? 0],
          [
            "Existencias a revisar",
            gifts.filter((g) => Number(g.pendingStock) > 0).length,
          ],
        ].map(([label, value]) => (
          <div
            key={String(label)}
            className="rounded-xl border bg-background p-4"
          >
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-2xl font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="space-y-4 rounded-2xl border bg-background p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="group"
            aria-label="Vista de presentes"
            className="flex max-w-full flex-wrap gap-1 rounded-xl bg-muted p-1"
          >
            {(
              [
                ["available", "Disponibles", Gift],
                ["pending", "Pendientes", CalendarDays],
                ["history", "Historial", Archive],
              ] as const
            ).map(([id, label, Icon]) => (
              <Button
                key={id}
                variant={view === id ? "secondary" : "ghost"}
                aria-pressed={view === id}
                className="gap-1.5 rounded-lg px-2.5 text-sm"
                onClick={() => {
                  setView(id);
                  setPage(1);
                  setSearch("");
                }}
              >
                <Icon
                  aria-hidden="true"
                  className="hidden h-4 w-4 min-[420px]:block"
                />
                {label}
              </Button>
            ))}
          </div>
          <Button variant="ghost" size="sm" onClick={() => void refresh()}>
            <RefreshCw aria-hidden="true" className="mr-1.5 h-4 w-4" />
            Actualizar
          </Button>
        </div>
        <Field label="Buscar presentes o destinatarios">
          <span className="relative block">
            <Search
              aria-hidden="true"
              className="absolute left-3 top-3 h-4 w-4 text-muted-foreground"
            />
            <Input
              className="pl-9"
              maxLength={120}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </span>
        </Field>
        {view === "history" && (
          <div className="grid min-w-0 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-3">
            <Field label="Tipo de registro">
              <select
                className={inputClass}
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value);
                  setPage(1);
                }}
              >
                <option value="all">Adquisiciones y entregas</option>
                <option value="acquisition">Adquisiciones</option>
                <option value="delivery">Entregas</option>
                <option value="plans">
                  Programaciones, incluidas las canceladas
                </option>
              </select>
            </Field>
            <Field label="Desde">
              <input
                type="date"
                className={inputClass}
                value={from}
                onChange={(e) => {
                  setFrom(e.target.value);
                  setPage(1);
                }}
              />
            </Field>
            <Field label="Hasta">
              <input
                type="date"
                className={inputClass}
                value={to}
                onChange={(e) => {
                  setTo(e.target.value);
                  setPage(1);
                }}
              />
            </Field>
          </div>
        )}
      </div>
      <Problem error={catalog.error} />
      <Problem
        error={
          view === "pending"
            ? plans.error
            : view === "history"
              ? history.error
              : null
        }
      />
      {view === "available" && (
        <section
          aria-label="Presentes disponibles"
          className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-3"
        >
          {catalog.isPending && <p role="status">Consultando existencias…</p>}
          {!catalog.isPending && !shown.length && (
            <p className="col-span-full rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">
              Todavía no hay presentes en esta vista. Podés registrar una
              adquisición o programar un detalle para más adelante.
            </p>
          )}
          {shown.map((g) => (
            <article
              key={g.id}
              className="min-w-0 space-y-4 rounded-2xl border bg-background p-5 shadow-sm"
            >
              <div className="flex items-start justify-between gap-2">
                <h3 className="min-w-0 break-words font-semibold">{g.name}</h3>
                <Gift
                  aria-hidden="true"
                  className="h-5 w-5 shrink-0 text-blue-600 dark:text-blue-300"
                />
              </div>
              <p>
                <span className="text-3xl font-semibold tracking-tight">
                  {number(g.stock)}
                </span>{" "}
                <span className="text-sm text-muted-foreground">{g.unit}</span>
              </p>
              <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <MapPin aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                <span className="break-words">
                  {g.location || g.warehouseName}
                </span>
              </p>
              {!g.active && (
                <p className="text-xs text-amber-800 dark:text-amber-200">
                  Artículo o depósito inactivo.
                </p>
              )}
              {Number(g.pendingStock) > 0 && (
                <p className="rounded-lg bg-amber-50 p-3 text-xs leading-5 text-amber-950 dark:bg-amber-950/30 dark:text-amber-200">
                  Hay {number(g.pendingStock)} {g.unit} entregadas con
                  existencias pendientes de revisar.
                </p>
              )}
              <div className="flex flex-wrap gap-1">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!!attempt || saving}
                  onClick={() =>
                    openModal({ kind: "acquisition", giftId: g.id })
                  }
                >
                  Registrar ingreso
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!!attempt || saving}
                  onClick={() => openModal({ kind: "plan", giftId: g.id })}
                >
                  Programar
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!!attempt || saving}
                  onClick={() => openModal({ kind: "edit-catalog", gift: g })}
                >
                  Editar
                </Button>
              </div>
            </article>
          ))}
        </section>
      )}
      {view === "pending" && (
        <section className="space-y-4" aria-label="Entregas pendientes">
          <p className="text-sm text-muted-foreground">
            Lo previsto sigue aquí hasta entregarlo o cancelarlo, aunque haya
            pasado su fecha.
          </p>
          {plans.isPending && <p role="status">Consultando programaciones…</p>}
          {plans.data && !plans.data.items.length && (
            <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">
              No hay entregas pendientes en esta vista.
            </p>
          )}
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            {plans.data?.items.map((p) => planCard(p))}
          </div>
          {plans.data && (
            <Pager page={page} total={plans.data.total} onChange={setPage} />
          )}
        </section>
      )}
      {view === "history" && (
        <section className="space-y-4" aria-label="Historial de presentes">
          {history.isPending && <p role="status">Consultando historial…</p>}
          {history.data && !history.data.items.length && (
            <p className="rounded-2xl border border-dashed p-8 text-center text-sm text-muted-foreground">
              No hay registros con estos filtros.
            </p>
          )}
          <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
            {history.data?.items.map((item) => {
              if (kind === "plans")
                return planCard(item as HospitalityGiftPlan, false);
              const r = item as HospitalityGiftRecord;
              return (
                <article
                  key={r.id}
                  className="min-w-0 space-y-3 rounded-2xl border bg-background p-4 shadow-sm sm:p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-[10px] font-medium uppercase tracking-widest text-muted-foreground">
                        {r.kind === "acquisition" ? "Adquisición" : "Entrega"}
                      </p>
                      <h3 className="mt-1 break-words font-semibold">
                        {r.giftName}
                      </h3>
                    </div>
                    <span className="rounded-full bg-muted px-2.5 py-1 text-xs">
                      {r.voidedAt
                        ? "Anulado"
                        : r.stockStatus === "pending"
                          ? "Stock a revisar"
                          : r.existingStock
                            ? "Ya ingresado en Inventario"
                            : "Registrado"}
                    </span>
                  </div>
                  <p className="text-sm">
                    {number(r.quantity)} {r.unit} · {formatDisplayDate(r.date)}
                  </p>
                  {r.recipient && (
                    <p className="break-words text-sm">
                      Para {r.recipient} · {GIFT_OCCASIONS[r.occasion]}
                    </p>
                  )}
                  {r.provenance && (
                    <p className="break-words text-sm">
                      Procedencia: {r.provenance}
                    </p>
                  )}
                  {r.totalCost !== null && (
                    <p className="text-sm">
                      Importe informativo: {money(r.totalCost)}
                    </p>
                  )}
                  {r.reference && (
                    <p className="break-words text-xs text-muted-foreground">
                      Referencia: {r.reference}
                    </p>
                  )}
                  {r.linkLabel && (
                    <p className="break-words text-xs text-muted-foreground">
                      {r.linkLabel}
                    </p>
                  )}
                  {r.notes && (
                    <p className="whitespace-pre-wrap break-words text-sm">
                      {r.notes}
                    </p>
                  )}
                  {r.stockStatus === "pending" && r.stockMessage && (
                    <p className="rounded-lg bg-amber-50 p-3 text-xs leading-5 text-amber-950 dark:bg-amber-950/30 dark:text-amber-200">
                      {r.stockMessage}
                    </p>
                  )}
                  {r.deliveredBy && (
                    <p className="text-xs">Entregó: {r.deliveredBy}</p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    Registró {r.createdByName} ·{" "}
                    {formatHotelDateTime(r.createdAt)}
                  </p>
                  {r.voidedAt && (
                    <p className="rounded-lg bg-muted/50 p-3 text-xs">
                      Anuló {r.voidedByName}: {r.voidReason}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {!r.voidedAt && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!!attempt || saving}
                        onClick={() => openModal({ kind: "void", record: r })}
                      >
                        Anular registro
                      </Button>
                    )}
                    {r.stockStatus === "pending" && !r.voidedAt && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!!attempt || saving}
                        onClick={() =>
                          void simple("/records/" + r.id + "/retry-stock")
                        }
                      >
                        Revisar existencias
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setChanges(r.id)}
                    >
                      Ver cambios
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
          {history.data && (
            <Pager page={page} total={history.data.total} onChange={setPage} />
          )}
        </section>
      )}
      <Dialog
        open={!!modal}
        onOpenChange={(open) => {
          if (!open && !saving) setModal(null);
        }}
      >
        <DialogContent
          className="max-h-[90dvh] w-[calc(100vw-2rem)] max-w-xl overflow-y-auto rounded-2xl [&>button:last-child]:hidden"
          onInteractOutside={(e) => {
            if (saving || attempt) e.preventDefault();
          }}
          onEscapeKeyDown={(e) => {
            if (saving) e.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle>{modal ? titles[modal.kind] : "Presente"}</DialogTitle>
            <DialogDescription>
              {modal?.kind === "plan"
                ? "Prepará el detalle ahora; las existencias se descuentan cuando se entregue."
                : "Guardamos quién registra cada movimiento y su fecha."}
            </DialogDescription>
          </DialogHeader>
          {modal && (
            <GiftEntryForm
              key={
                modal.kind +
                ":" +
                (modal.plan?.id || modal.record?.id || modal.giftId || "new")
              }
              modal={modal}
              catalog={gifts}
              userId={userId}
              userName={user?.fullName || user?.username || ""}
              locked={!!attempt}
              saving={saving}
              onSubmit={submit}
              onClose={() => setModal(null)}
            />
          )}
          <Problem error={error} />
          {(error as any)?.status === 409 && !attempt && (
            <Button
              variant="outline"
              disabled={saving}
              onClick={() => void reloadCurrent()}
            >
              Actualizar datos sin borrar lo escrito
            </Button>
          )}
          {attempt && (
            <p className="text-xs text-muted-foreground">
              Conservamos el envío pendiente. Podés cerrar esta ventana y
              comprobar su resultado desde el aviso de la pantalla.
            </p>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!changes}
        onOpenChange={(open) => {
          if (!open) setChanges(null);
        }}
      >
        <DialogContent className="max-h-[85dvh] w-[calc(100vw-2rem)] max-w-xl overflow-y-auto rounded-2xl">
          <DialogHeader>
            <DialogTitle>Historial de cambios</DialogTitle>
            <DialogDescription>
              Quién registró y corrigió esta atención de hospitalidad.
            </DialogDescription>
          </DialogHeader>
          {changes && <ChangeHistory id={changes} userId={userId} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
