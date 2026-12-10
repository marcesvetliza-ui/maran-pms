import { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/App";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatDisplayDate } from "@shared/date-display";
import { formatHotelDateTime } from "@/lib/hotelTime";
import {
  RECONCILIATION_PERMISSION,
  parseBankCsv,
  cents,
  money,
  type BankImportInput,
  type BankLine,
  type ReconciliationGroup,
  type ReconciliationSource,
  type ReconciliationInput,
} from "@shared/bankReconciliation";
const root = "/api/bank-reconciliation";
const amountLabel = (s: string) =>
  new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS" }).format(
    Number(s),
  );
const stateLabel = {
  pending: "Pendiente",
  partial: "Parcial",
  reconciled: "Conciliado",
  review: "Revisar: cambió el origen",
  excluded: "Excluido",
};
const selectClass =
  "h-10 w-full rounded-md border border-input bg-background px-2 text-sm";
async function request(path: string, body: unknown, method = "POST") {
  const response = await fetch(root + path, {
    method,
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const value = await response.json();
  if (!response.ok)
    throw Object.assign(
      new Error(value.message || "No se pudo completar la operación"),
      { status: response.status },
    );
  return value;
}
async function get(path: string) {
  return (await apiRequest("GET", root + path)).json();
}
function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block min-w-0 space-y-1 text-sm">
      <span>{label}</span>
      {children}
    </label>
  );
}
function ErrorBox({ error }: { error: unknown }) {
  return error ? (
    <p
      role="alert"
      className="whitespace-pre-wrap rounded border border-destructive p-3 text-sm text-destructive"
    >
      {(error as Error).message || "No se pudo cargar la información"}
    </p>
  ) : null;
}
function Pagination({
  page,
  total,
  size,
  onChange,
}: {
  page: number;
  total: number;
  size: number;
  onChange: (n: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <Button
        variant="outline"
        disabled={page === 1}
        onClick={() => onChange(page - 1)}
      >
        Anterior
      </Button>
      <span>
        {total} registros · Página {page}
      </span>
      <Button
        variant="outline"
        disabled={page * size >= total}
        onClick={() => onChange(page + 1)}
      >
        Siguiente
      </Button>
    </div>
  );
}
export function BankStatementImport({
  onImported,
}: {
  onImported: () => void;
}) {
  const [account, setAccount] = useState(""),
    [csv, setCsv] = useState(""),
    [filename, setFilename] = useState("extracto.csv"),
    [delimiter, setDelimiter] = useState<";" | "," | "\t">(";"),
    [decimal, setDecimal] = useState<"," | ".">(","),
    [dateFormat, setDateFormat] = useState<"dmy" | "ymd">("dmy");
  const [columns, setColumns] = useState<BankImportInput["columns"]>({
    date: 0,
    description: 1,
    reference: 2,
    amount: 3,
    credit: null,
    debit: null,
  });
  const [mode, setMode] = useState("amount"),
    [preview, setPreview] = useState<any>(null),
    [attempt, setAttempt] = useState<BankImportInput | null>(null),
    [success, setSuccess] = useState("");
  let headers: string[] = [];
  try {
    headers = parseBankCsv(csv, delimiter)[0] ?? [];
  } catch {}
  const current = (): BankImportInput => ({
    requestId: crypto.randomUUID(),
    account: account.trim(),
    currency: "ARS",
    filename,
    csv,
    delimiter,
    decimal,
    dateFormat,
    columns: {
      ...columns,
      ...(mode === "amount" ? { credit: null, debit: null } : { amount: null }),
    },
  });
  const check = useMutation({
    mutationFn: () => request("/preview", current()),
    onSuccess: setPreview,
  });
  const save = useMutation({
    mutationFn: (body: BankImportInput) => request("/imports", body),
    onSuccess: (r) => {
      setSuccess(
        `${r.newCount} movimientos incorporados · ${r.duplicateCount} repetidos omitidos`,
      );
      setAttempt(null);
      setPreview(null);
      onImported();
    },
    onError: (e: any) => {
      if ([400, 409].includes(e.status)) setAttempt(null);
    },
  });
  const changed = () => {
    setPreview(null);
    setSuccess("");
  };
  const columnSelect = (
    name: keyof typeof columns,
    label: string,
    optional = false,
  ) => (
    <Field label={label}>
      <select
        aria-label={label}
        className={selectClass}
        value={columns[name] ?? ""}
        onChange={(e) => {
          setColumns({
            ...columns,
            [name]: e.target.value === "" ? null : Number(e.target.value),
          });
          changed();
        }}
      >
        {optional && <option value="">Sin columna</option>}
        {headers.map((v, i) => (
          <option key={i} value={i}>
            {i + 1} · {v || "Sin título"}
          </option>
        ))}
      </select>
    </Field>
  );
  return (
    <section className="space-y-4 rounded-lg border p-4">
      <h2 className="text-lg font-semibold">Importar extracto en pesos</h2>
      <p className="text-sm text-muted-foreground">
        Guardá el extracto como CSV con encabezados. Elegí una cuenta
        identificable y usá siempre el mismo nombre. Revisá la vista previa
        antes de incorporarlo.
      </p>
      <fieldset
        disabled={!!attempt || save.isPending || check.isPending}
        className="space-y-4 min-w-0"
      >
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Banco y cuenta">
            <Input
              aria-label="Banco y cuenta"
              value={account}
              maxLength={100}
              placeholder="Ej.: Banco · cuenta terminada en 1234"
              onChange={(e) => {
                setAccount(e.target.value);
                changed();
              }}
            />
          </Field>
          <Field label="Archivo CSV">
            <Input
              aria-label="Archivo CSV"
              type="file"
              accept=".csv,text/csv"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                if (file.size > 500000) {
                  setSuccess("El archivo debe tener hasta 500 KB");
                  return;
                }
                setFilename(file.name);
                setCsv(await file.text());
                changed();
              }}
            />
          </Field>
        </div>
        <Field label="Contenido CSV">
          <Textarea
            aria-label="Contenido CSV"
            value={csv}
            rows={5}
            placeholder={
              "Fecha;Detalle;Referencia;Importe\n01/11/2026;Acreditación;REF-1;1.234,56"
            }
            onChange={(e) => {
              setCsv(e.target.value);
              changed();
            }}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Separador de columnas">
            <select
              aria-label="Separador de columnas"
              className={selectClass}
              value={delimiter}
              onChange={(e) => {
                setDelimiter(e.target.value as any);
                changed();
              }}
            >
              <option value=";">Punto y coma</option>
              <option value=",">Coma</option>
              <option value={"\t"}>Tabulación</option>
            </select>
          </Field>
          <Field label="Separador decimal">
            <select
              aria-label="Separador decimal"
              className={selectClass}
              value={decimal}
              onChange={(e) => {
                setDecimal(e.target.value as any);
                changed();
              }}
            >
              <option value=",">Coma: 1.234,56</option>
              <option value=".">Punto: 1,234.56</option>
            </select>
          </Field>
          <Field label="Formato de fecha">
            <select
              aria-label="Formato de fecha"
              className={selectClass}
              value={dateFormat}
              onChange={(e) => {
                setDateFormat(e.target.value as any);
                changed();
              }}
            >
              <option value="dmy">Día/mes/año</option>
              <option value="ymd">Año-mes-día</option>
            </select>
          </Field>
          <Field label="Importes">
            <select
              aria-label="Importes"
              className={selectClass}
              value={mode}
              onChange={(e) => {
                setMode(e.target.value);
                changed();
              }}
            >
              <option value="amount">Una columna con signo</option>
              <option value="split">Crédito y débito separados</option>
            </select>
          </Field>
        </div>
        {!!headers.length && (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {columnSelect("date", "Columna fecha")}
            {columnSelect("description", "Columna descripción")}
            {columnSelect("reference", "Columna referencia", true)}
            {mode === "amount" ? (
              columnSelect("amount", "Columna importe")
            ) : (
              <>
                {columnSelect("credit", "Columna crédito")}
                {columnSelect("debit", "Columna débito")}
              </>
            )}
          </div>
        )}
        <Button
          disabled={!csv || account.trim().length < 2}
          onClick={() => {
            setPreview(null);
            check.mutate();
          }}
        >
          Revisar importación
        </Button>
      </fieldset>
      <ErrorBox error={check.error} />
      <ErrorBox error={save.error} />
      {success && <p role="status">{success}</p>}
      {preview && (
        <div className="space-y-3">
          <p>
            {preview.newCount} nuevos · {preview.duplicateCount} repetidos ·{" "}
            {preview.errors.length} errores
          </p>
          <p className="text-xs text-muted-foreground">
            Se comparan cuenta, fecha, importe, descripción y referencia. Filas
            idénticas dentro del mismo archivo se conservan como ocurrencias
            distintas; las ya importadas se omiten. Para distinguir operaciones
            iguales usá su referencia bancaria.
          </p>
          {preview.errors.map((e: string) => (
            <p key={e} className="text-sm text-destructive">
              {e}
            </p>
          ))}
          <div className="max-h-80 overflow-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className="p-2 text-left">Fecha</th>
                  <th className="p-2 text-left">Detalle</th>
                  <th className="p-2 text-right">Importe</th>
                  <th>Resultado</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r: any) => (
                  <tr key={r.row} className="border-t">
                    <td className="p-2 whitespace-nowrap">
                      {formatDisplayDate(r.date)}
                    </td>
                    <td className="p-2">
                      {r.description}
                      <span className="block text-muted-foreground">
                        {r.reference}
                      </span>
                    </td>
                    <td className="p-2 text-right whitespace-nowrap">
                      {amountLabel(r.amount)}
                    </td>
                    <td>{r.duplicate ? "Repetido" : "Nuevo"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button
            disabled={
              save.isPending ||
              preview.errors.length > 0 ||
              preview.rows.length === 0
            }
            onClick={() => {
              const body = attempt ?? current();
              setAttempt(body);
              save.mutate(body);
            }}
          >
            {save.isPending
              ? "Importando…"
              : attempt
                ? "Reintentar la misma importación"
                : "Confirmar importación"}
          </Button>
        </div>
      )}
      {attempt && save.isError && (
        <p className="text-sm">
          La respuesta no pudo confirmarse. Reintentá el mismo envío: conservará
          su identificador y no repetirá los movimientos.
        </p>
      )}
    </section>
  );
}
function MatchEditor({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient(),
    { user } = useAuth(),
    cacheKey = `bank-reconciliation-attempt:${user?.id}:${id}`;
  const [attempt, setAttemptState] = useState<ReconciliationInput | null>(
    () => {
      try {
        return JSON.parse(sessionStorage.getItem(cacheKey) || "null");
      } catch {
        return null;
      }
    },
  );
  const setAttempt = (v: ReconciliationInput | null) => {
    setAttemptState(v);
    try {
      if (v) sessionStorage.setItem(cacheKey, JSON.stringify(v));
      else sessionStorage.removeItem(cacheKey);
    } catch {}
  };
  const detail = useQuery<{ line: BankLine; groups: ReconciliationGroup[] }>({
      queryKey: [root, "line", id],
      queryFn: () => get("/lines/" + id),
    }),
    l = detail.data?.line;
  const [from, setFrom] = useState(""),
    [to, setTo] = useState(""),
    [search, setSearch] = useState(""),
    [kind, setKind] = useState("all"),
    [page, setPage] = useState(1),
    [query, setQuery] = useState("");
  const [selected, setSelected] = useState<
      Array<{ source: ReconciliationSource; amount: string }>
    >([]),
    [amount, setAmount] = useState(""),
    [note, setNote] = useState(""),
    [observation, setObservation] = useState(""),
    [voidTarget, setVoidTarget] = useState(""),
    [reason, setReason] = useState("");
  useEffect(() => {
    if (l && !from) {
      setFrom(l.date.slice(0, 7) + "-01");
      setTo(l.date);
      setAmount(l.remaining);
      setObservation(l.note);
    }
  }, [l]);
  const sources = useQuery<{
    items: ReconciliationSource[];
    total: number;
    page: number;
  }>({
    queryKey: [root, "sources", query],
    queryFn: () => get("/sources?" + query),
    enabled: !!query,
  });
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: [root] });
  };
  const match = useMutation({
    mutationFn: (body: ReconciliationInput) => request("/reconcile", body),
    onSuccess: async () => {
      setAttempt(null);
      setSelected([]);
      setQuery("");
      await refresh();
      const refreshed = await detail.refetch();
      setAmount(refreshed.data?.line.remaining ?? "");
    },
    onError: (e: any) => {
      if ([400, 409].includes(e.status)) setAttempt(null);
    },
  });
  const change = useMutation({
    mutationFn: ({
      path,
      body,
      method,
    }: {
      path: string;
      body: any;
      method?: string;
    }) => request(path, body, method),
    onSuccess: async () => {
      setReason("");
      setVoidTarget("");
      await refresh();
    },
  });
  let net = 0,
    validAmounts = true;
  for (const s of selected) {
    try {
      net += Math.sign(cents(s.source.amount)) * cents(s.amount);
    } catch {
      validAmounts = false;
    }
  }
  let target: number | undefined;
  try {
    target = cents(amount);
  } catch {}
  const makeQuery = (n = 1) => {
    setPage(n);
    const next = new URLSearchParams({
      from,
      to,
      search,
      kind,
      page: String(n),
    }).toString();
    if (next === query) void sources.refetch();
    else setQuery(next);
  };
  if (!l)
    return (
      <div className="rounded border p-4">
        <ErrorBox error={detail.error} />
        <p>Cargando movimiento…</p>
        <Button variant="outline" onClick={onClose}>
          Volver
        </Button>
      </div>
    );
  return (
    <section className="space-y-5 rounded-lg border p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{l.description}</h2>
          <p className="text-sm">
            {l.account} · {formatDisplayDate(l.date)} · {l.reference}
          </p>
          <p className="font-semibold">
            {amountLabel(l.amount)} · {stateLabel[l.status]}
          </p>
          <p className="text-sm">
            Pendiente de vincular: {amountLabel(l.remaining)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={detail.isFetching || change.isPending || match.isPending}
            onClick={() => {
              void detail.refetch();
              if (query) void sources.refetch();
            }}
          >
            Actualizar información
          </Button>
          <Button variant="outline" onClick={onClose}>
            Volver a la bandeja
          </Button>
        </div>
      </div>
      <fieldset disabled={change.isPending || !!attempt} className="space-y-2">
        <Field label="Observación de seguimiento">
          <Textarea
            aria-label="Observación de seguimiento"
            value={observation}
            onChange={(e) => setObservation(e.target.value)}
            maxLength={1500}
          />
        </Field>
        <Button
          variant="outline"
          onClick={() =>
            change.mutate({
              path: "/lines/" + id,
              method: "PATCH",
              body: {
                version: l.version,
                note: observation,
                excludedReason: l.excludedReason,
              },
            })
          }
        >
          Guardar observación
        </Button>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Motivo de exclusión">
            <Input
              aria-label="Motivo de exclusión"
              value={reason}
              maxLength={1000}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <Button
            variant="outline"
            disabled={!l.excludedReason && reason.trim().length < 3}
            onClick={() =>
              change.mutate({
                path: "/lines/" + id,
                method: "PATCH",
                body: {
                  version: l.version,
                  note: observation,
                  excludedReason: l.excludedReason ? null : reason,
                },
              })
            }
          >
            {l.excludedReason ? "Volver a incluir" : "Excluir del análisis"}
          </Button>
        </div>
        {l.excludedReason && (
          <p className="text-sm">Excluido: {l.excludedReason}</p>
        )}
      </fieldset>
      <ErrorBox error={change.error} />
      {!l.excludedReason && cents(l.remaining) !== 0 && (
        <fieldset
          disabled={!!attempt || match.isPending}
          className="min-w-0 space-y-4"
        >
          <h3 className="font-semibold">
            Vincular cobros y deducciones existentes
          </h3>
          <p className="text-sm text-muted-foreground">
            Los importes de origen son de Caja en pesos o comprobantes
            administrativos. La búsqueda muestra propuestas para revisar; no
            confirma coincidencias automáticamente. Podés seleccionar varios
            cobros y aplicar solo una parte.
          </p>
          <form
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
            onSubmit={(e) => {
              e.preventDefault();
              makeQuery();
            }}
          >
            <Field label="Cobros desde">
              <Input
                aria-label="Cobros desde"
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </Field>
            <Field label="Cobros hasta">
              <Input
                aria-label="Cobros hasta"
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </Field>
            <Field label="Buscar origen">
              <Input
                aria-label="Buscar origen"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Referencia, huésped o número"
              />
            </Field>
            <Field label="Tipo de origen">
              <select
                aria-label="Tipo de origen"
                className={selectClass}
                value={kind}
                onChange={(e) => setKind(e.target.value)}
              >
                <option value="all">Cobros y deducciones</option>
                <option value="cash">Cobros</option>
                <option value="document">Liquidaciones y resúmenes</option>
              </select>
            </Field>
            <Button type="submit" disabled={!from || !to}>
              Buscar cobros y comprobantes
            </Button>
          </form>
          <ErrorBox error={sources.error} />
          {sources.isFetching && <p>Consultando orígenes…</p>}
          {sources.data && (
            <div className="space-y-3">
              <ul className="space-y-2">
                {sources.data.items.map((s) => (
                  <li
                    key={s.kind + s.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border p-3"
                  >
                    <div className="min-w-0 break-words text-sm">
                      <p className="font-medium">
                        {s.kind === "document" ? "Deducción · " : ""}
                        {s.label || s.id}
                      </p>
                      <p>
                        {formatDisplayDate(s.date)} · {s.method} · {s.reference}
                      </p>
                      <p>
                        Disponible: {amountLabel(s.remaining)}
                        {s.deductions &&
                          ` · Gastos e impuestos: ${amountLabel(s.deductions.expenses)} · Retenciones a favor: ${amountLabel(s.deductions.taxCredits)}`}
                      </p>
                      {Math.sign(cents(s.amount)) * cents(s.remaining) ===
                        cents(l.remaining) && (
                        <p className="text-xs text-muted-foreground">
                          Coincide en importe; verificá la referencia
                        </p>
                      )}
                    </div>
                    <Button
                      variant="outline"
                      disabled={selected.some(
                        (v) => v.source.kind === s.kind && v.source.id === s.id,
                      )}
                      onClick={() =>
                        setSelected([
                          ...selected,
                          { source: s, amount: s.remaining },
                        ])
                      }
                    >
                      Seleccionar
                    </Button>
                  </li>
                ))}
              </ul>
              <Pagination
                page={page}
                total={sources.data.total}
                size={30}
                onChange={makeQuery}
              />
            </div>
          )}
          {selected.length > 0 && (
            <div className="space-y-3">
              <h4 className="font-medium">Selección para esta conciliación</h4>
              {selected.map((s, i) => (
                <div
                  key={s.source.kind + s.source.id}
                  className="grid items-end gap-2 rounded border p-3 sm:grid-cols-[1fr_160px_auto]"
                >
                  <p className="min-w-0 break-words text-sm">
                    {s.source.label || s.source.id}
                    <span className="block text-muted-foreground">
                      {cents(s.source.amount) < 0 ? "Se descuenta" : "Se suma"}{" "}
                      · Máximo {amountLabel(s.source.remaining)}
                    </span>
                  </p>
                  <Field label={`Aplicar ${i + 1}`}>
                    <Input
                      aria-label={`Aplicar ${i + 1}`}
                      inputMode="decimal"
                      value={s.amount}
                      onChange={(e) =>
                        setSelected(
                          selected.map((x, n) =>
                            n === i ? { ...x, amount: e.target.value } : x,
                          ),
                        )
                      }
                    />
                  </Field>
                  <Button
                    variant="outline"
                    onClick={() =>
                      setSelected(selected.filter((_, n) => n !== i))
                    }
                  >
                    Quitar
                  </Button>
                </div>
              ))}
              <Field label="Importe del extracto a conciliar">
                <Input
                  aria-label="Importe del extracto a conciliar"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </Field>
              <p className="text-xs text-muted-foreground">
                En estos importes usá punto decimal, sin separador de miles.
                Conservá el signo del extracto.
              </p>
              <p>
                Neto seleccionado:{" "}
                {validAmounts ? amountLabel(money(net)) : "Revisá los importes"}{" "}
                · Diferencia:{" "}
                {validAmounts && target !== undefined
                  ? amountLabel(money(target - net))
                  : "—"}
              </p>
              <Field label="Nota de la conciliación">
                <Textarea
                  aria-label="Nota de la conciliación"
                  value={note}
                  maxLength={1500}
                  onChange={(e) => setNote(e.target.value)}
                />
              </Field>
              <Button
                disabled={
                  !validAmounts || target !== net || !target || match.isPending
                }
                onClick={() => {
                  const body: ReconciliationInput = {
                    requestId: crypto.randomUUID(),
                    lineId: id,
                    amount,
                    note,
                    sources: selected.map((s) => ({
                      kind: s.source.kind,
                      id: s.source.id,
                      amount: s.amount,
                      fingerprint: s.source.fingerprint,
                    })),
                  };
                  setAttempt(body);
                  match.mutate(body);
                }}
              >
                Confirmar conciliación
              </Button>
            </div>
          )}
        </fieldset>
      )}
      <ErrorBox error={match.error} />
      {attempt && (
        <div className="space-y-2 rounded border p-3">
          <p className="text-sm">
            Hay un envío pendiente de confirmación. Reintentá el mismo envío
            para consultar o completar su resultado sin duplicarlo.
          </p>
          <Button
            disabled={match.isPending}
            onClick={() => match.mutate(attempt)}
          >
            Reintentar el mismo envío
          </Button>
        </div>
      )}
      <section className="space-y-3">
        <h3 className="font-semibold">Historial de vinculaciones</h3>
        {!detail.data?.groups.length && (
          <p className="text-sm text-muted-foreground">
            Todavía no hay vinculaciones.
          </p>
        )}
        {detail.data?.groups.map((g) => (
          <article key={g.id} className="space-y-2 rounded border p-3 text-sm">
            <p className="font-medium">
              {amountLabel(g.amount)} ·{" "}
              {g.voidedAt
                ? "Deshecha"
                : g.stale
                  ? "Revisar origen modificado"
                  : "Confirmada"}
            </p>
            <p>
              {g.createdBy} · {formatHotelDateTime(g.createdAt)} · {g.note}
            </p>
            {g.sources.map((s) => (
              <p className="break-words" key={s.kind + s.id}>
                {s.kind === "document" ? "Deducción" : "Cobro"}:{" "}
                {s.snapshot.label || s.id} · {amountLabel(s.amount)}
                {s.changed ? " · El origen cambió o ya no está activo" : ""}
              </p>
            ))}
            {g.voidReason && <p>Motivo: {g.voidReason}</p>}
            {!g.voidedAt && (
              <>
                <Button
                  variant="outline"
                  disabled={!!attempt || change.isPending}
                  onClick={() => {
                    setVoidTarget(g.id);
                    setReason("");
                  }}
                >
                  Deshacer vinculación
                </Button>
                {voidTarget === g.id && (
                  <div className="flex flex-wrap items-end gap-2">
                    <Field label="Motivo para deshacer">
                      <Input
                        aria-label="Motivo para deshacer"
                        maxLength={1000}
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                      />
                    </Field>
                    <Button
                      disabled={
                        reason.trim().length < 3 ||
                        change.isPending ||
                        !!attempt
                      }
                      onClick={() =>
                        change.mutate({
                          path: "/reconciliations/" + g.id + "/void",
                          body: { reason },
                        })
                      }
                    >
                      Confirmar deshacer
                    </Button>
                  </div>
                )}
              </>
            )}
          </article>
        ))}
      </section>
    </section>
  );
}
export default function BankReconciliationPage() {
  const { hasPermission } = useAuth(),
    qc = useQueryClient(),
    allowed = hasPermission(RECONCILIATION_PERMISSION);
  const [tab, setTab] = useState("inbox"),
    [page, setPage] = useState(1),
    [search, setSearch] = useState(""),
    [account, setAccount] = useState(""),
    [from, setFrom] = useState(""),
    [to, setTo] = useState(""),
    [applied, setApplied] = useState(""),
    [selected, setSelected] = useState("");
  const list = useQuery<{
    items: BankLine[];
    total: number;
    accounts: Array<{ key: string; label: string }>;
  }>({
    queryKey: [root, "lines", applied, page],
    queryFn: () => get("/lines?" + applied + "&page=" + page),
    enabled: allowed,
  });
  const imports = useQuery<any[]>({
    queryKey: [root, "imports"],
    queryFn: () => get("/imports"),
    enabled: allowed && tab === "imports",
  });
  const [downloadError, setDownloadError] = useState<Error | null>(null);
  const download = async (id: string) => {
    try {
      setDownloadError(null);
      const r = await get("/imports/" + id),
        a = document.createElement("a"),
        url = URL.createObjectURL(
          new Blob([r.csv], { type: "text/csv;charset=utf-8" }),
        );
      a.href = url;
      a.download = r.filename.replace(/[\\/]/g, "_");
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setDownloadError(e as Error);
    }
  };
  if (!allowed)
    return (
      <div className="p-6">
        Necesitás el permiso de conciliación bancaria para trabajar en esta
        pantalla.
      </div>
    );
  return (
    <main className="min-w-0 space-y-5 p-4 md:p-6">
      <header>
        <h1 className="text-2xl font-bold">
          Conciliación bancaria y de tarjetas
        </h1>
        <p className="mt-2 text-muted-foreground">
          Revisá acreditaciones, vinculá cobros y comprobantes existentes, y
          dejá observaciones. Los pendientes no impiden trabajar en Caja ni en
          Recepción.
        </p>
      </header>
      <nav
        className="flex flex-wrap gap-2"
        aria-label="Secciones de conciliación"
      >
        {[
          ["inbox", "Movimientos del extracto"],
          ["new", "Importar CSV"],
          ["imports", "Importaciones"],
        ].map(([key, label]) => (
          <Button
            key={key}
            variant={tab === key ? "default" : "outline"}
            onClick={() => {
              setTab(key);
              setSelected("");
            }}
          >
            {label}
          </Button>
        ))}
      </nav>
      {tab === "new" && (
        <BankStatementImport
          onImported={() => {
            qc.invalidateQueries({ queryKey: [root] });
          }}
        />
      )}
      {tab === "inbox" &&
        (selected ? (
          <MatchEditor
            key={selected}
            id={selected}
            onClose={() => setSelected("")}
          />
        ) : (
          <section className="space-y-4">
            <form
              className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
              onSubmit={(e) => {
                e.preventDefault();
                setPage(1);
                setApplied(
                  new URLSearchParams({
                    search,
                    account,
                    ...(from ? { from } : {}),
                    ...(to ? { to } : {}),
                  }).toString(),
                );
              }}
            >
              <Field label="Buscar en el extracto">
                <Input
                  aria-label="Buscar en el extracto"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </Field>
              <Field label="Cuenta">
                <select
                  aria-label="Cuenta"
                  className={selectClass}
                  value={account}
                  onChange={(e) => setAccount(e.target.value)}
                >
                  <option value="">Todas las cuentas</option>
                  {list.data?.accounts.map((a) => (
                    <option key={a.key} value={a.key}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Desde">
                <Input
                  aria-label="Desde"
                  type="date"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                />
              </Field>
              <Field label="Hasta">
                <Input
                  aria-label="Hasta"
                  type="date"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                />
              </Field>
              <Button type="submit">Aplicar filtros</Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => list.refetch()}
              >
                Actualizar
              </Button>
            </form>
            <ErrorBox error={list.error} />
            {list.isFetching && <p>Consultando extractos…</p>}
            {list.data && !list.data.items.length && (
              <p className="rounded border p-6 text-muted-foreground">
                Todavía no hay movimientos para estos filtros. Podés empezar
                importando un extracto CSV.
              </p>
            )}
            <ul className="space-y-3">
              {list.data?.items.map((l) => (
                <li
                  key={l.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4"
                >
                  <div className="min-w-0 break-words">
                    <p className="font-medium">{l.description}</p>
                    <p className="text-sm text-muted-foreground">
                      {l.account} · {formatDisplayDate(l.date)} · {l.reference}
                    </p>
                    <p>
                      {amountLabel(l.amount)} ·{" "}
                      <span>{stateLabel[l.status]}</span>
                    </p>
                    <p className="text-sm">
                      Por vincular: {amountLabel(l.remaining)}
                    </p>
                  </div>
                  <Button variant="outline" onClick={() => setSelected(l.id)}>
                    Revisar movimiento
                  </Button>
                </li>
              ))}
            </ul>
            <Pagination
              page={page}
              total={list.data?.total ?? 0}
              size={25}
              onChange={setPage}
            />
          </section>
        ))}
      {tab === "imports" && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Últimas 100 importaciones</h2>
          <ErrorBox error={imports.error} />
          <ErrorBox error={downloadError} />
          {imports.data?.map((i) => (
            <article
              key={i.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded border p-4"
            >
              <div className="min-w-0 break-words">
                <p className="font-medium">
                  {i.filename} · {i.account}
                </p>
                <p className="text-sm">
                  {i.newCount} nuevos · {i.duplicateCount} repetidos ·{" "}
                  {i.createdBy}
                </p>
              </div>
              <Button variant="outline" onClick={() => download(i.id)}>
                Descargar original
              </Button>
            </article>
          ))}
          {imports.data?.length === 0 && <p>No hay importaciones todavía.</p>}
        </section>
      )}
    </main>
  );
}
