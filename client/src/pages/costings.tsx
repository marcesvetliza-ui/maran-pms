import { useEffect, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { ArrowLeft, Calculator, Copy, Plus, Save, Trash2 } from "lucide-react";
import { useAuth } from "@/App";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, parseApiErrorPayload } from "@/lib/queryClient";
import { formatDisplayDateTime } from "@shared/date-display";
import {
  COSTINGS as P,
  COSTING_ROOT as ROOT,
  COSTING_MODES,
  COSTING_TAX,
  COSTING_BUILTINS,
  calculateCosting,
  emptyCosting,
  type CostingDocument,
  type CostingLine,
  type CostingTotals,
  type CostingCatalog,
  type CostingCatalogItem,
  type CostingCategory,
} from "@shared/costings";
const money = (cents: number) =>
  new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency: "ARS",
    minimumFractionDigits: 2,
  }).format(cents / 100);
const modeOptions = Object.entries(COSTING_MODES);
const selectStyle =
  "w-full h-9 rounded-md border border-input bg-background px-2 text-sm";
const read = async <T,>(url: string): Promise<T> =>
  (await apiRequest("GET", url)).json();
type Detail = {
  id: string;
  version: number;
  document: CostingDocument;
  totals: CostingTotals;
  history: { version: number; actor_name: string; created_at: string }[];
};
type WriteJob = {
  method: string;
  path: string;
  data: any;
  done: (result: any) => void;
};
function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="grid gap-1.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}
function NumberInput({
  value,
  onChange,
  label,
  min = "0",
  step = "0.01",
  disabled = false,
}: {
  value: string | number;
  onChange: (v: string) => void;
  label: string;
  min?: string;
  step?: string;
  disabled?: boolean;
}) {
  return (
    <Input
      type="number"
      min={min}
      step={step}
      value={value}
      aria-label={label}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
    />
  );
}

export default function CostingsPage() {
  const { hasPermission } = useAuth();
  if (!hasPermission(P.view))
    return (
      <div className="p-6" role="alert">
        No tenés permiso para consultar los costos internos.
      </div>
    );
  return <CostingWorkspace />;
}
function CostingWorkspace() {
  const { hasPermission } = useAuth(),
    canManage = hasPermission(P.manage),
    canCatalog = hasPermission(P.catalog);
  const [location] = useLocation(),
    queryClient = useQueryClient(),
    { toast } = useToast();
  const [tab, setTab] = useState(
    location.endsWith("/catalogo") ? "catalog" : "list",
  );
  const [templates, setTemplates] = useState(false),
    [archived, setArchived] = useState(false),
    [search, setSearch] = useState(""),
    [page, setPage] = useState(1);
  const [editing, setEditing] = useState(false),
    [document, setDocument] = useState<CostingDocument>(emptyCosting),
    [detail, setDetail] = useState<Detail | null>(null);
  const [shownVersion, setShownVersion] = useState(0),
    [historicalTotals, setHistoricalTotals] = useState<CostingTotals | null>(
      null,
    ),
    [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(false),
    [uncertain, setUncertain] = useState(false);
  const pending = useRef<
    (WriteJob & { requestId: string; fingerprint: string }) | null
  >(null);
  const [categoryEdit, setCategoryEdit] =
      useState<Partial<CostingCategory> | null>(null),
    [itemEdit, setItemEdit] = useState<Partial<CostingCatalogItem> | null>(
      null,
    );
  const [addOpen, setAddOpen] = useState(false),
    [addCategory, setAddCategory] = useState(""),
    [addItem, setAddItem] = useState(""),
    [freeName, setFreeName] = useState("");
  const catalog = useQuery<CostingCatalog>({
    queryKey: [ROOT, "catalog"],
    queryFn: () => read(`${ROOT}/catalog`),
  });
  const list = useQuery<{ items: any[]; total: number; page: number }>({
    queryKey: [ROOT, "list", templates, archived, search, page],
    queryFn: () =>
      read(
        `${ROOT}?templates=${Number(templates)}&archived=${Number(archived)}&search=${encodeURIComponent(search)}&page=${page}`,
      ),
    enabled: !editing && tab === "list",
  });
  const writer = useMutation({
    mutationFn: async (job: WriteJob | undefined) => {
      const fingerprint = job
        ? JSON.stringify({ method: job.method, path: job.path, data: job.data })
        : pending.current?.fingerprint;
      if (pending.current && fingerprint !== pending.current.fingerprint)
        throw new Error(
          "Hay un guardado sin confirmar. Usá Reintentar guardado pendiente antes de hacer otro envío.",
        );
      if (!pending.current) {
        if (!job) throw new Error("No hay un guardado pendiente");
        pending.current = {
          ...job,
          data: structuredClone(job.data),
          requestId: crypto.randomUUID(),
          fingerprint: fingerprint!,
        };
      }
      const attempt = pending.current;
      try {
        return {
          result: await (
            await apiRequest(attempt.method, attempt.path, {
              ...attempt.data,
              requestId: attempt.requestId,
            })
          ).json(),
          attempt,
        };
      } catch (error: any) {
        if (/^4\d\d:/.test(error.message)) {
          pending.current = null;
          setUncertain(false);
        } else setUncertain(true);
        throw error;
      }
    },
    onSuccess: ({ result, attempt }) => {
      pending.current = null;
      setUncertain(false);
      attempt.done(result);
      queryClient.invalidateQueries({ queryKey: [ROOT] });
      toast({ title: "Guardado en el Costeador" });
    },
    onError: (error: any) =>
      toast({
        title: "No se pudo confirmar el guardado",
        description: parseApiErrorPayload(error)?.error || error.message,
        variant: "destructive",
      }),
  });
  useEffect(() => {
    if (!dirty) return;
    const prevent = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [dirty]);
  const allowLeave = () =>
    !dirty ||
    window.confirm(
      "Hay cambios sin guardar en este costeo. ¿Querés descartarlos?",
    );
  const update = <K extends keyof CostingDocument>(
    key: K,
    value: CostingDocument[K],
  ) => {
    setDocument((d) => ({ ...d, [key]: value }));
    setDirty(true);
  };
  const setLine = (key: string, patch: Partial<CostingLine>) =>
    update(
      "lines",
      document.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)),
    );
  let totals: CostingTotals | null = historicalTotals,
    calculationError = "";
  if (!historicalTotals)
    try {
      totals = calculateCosting(document);
    } catch (e: any) {
      calculationError = e.issues?.[0]?.message || e.message;
    }
  const historical = !!detail && shownVersion !== detail.version,
    writable = canManage && !historical && !uncertain;
  const unitName =
    document.saleUnit === "person"
      ? "persona"
      : document.saleUnit === "package"
        ? "paquete"
        : "evento";
  function receive(result: Detail) {
    setDetail({ ...result, history: result.history || [] });
    setShownVersion(result.version);
    setHistoricalTotals(null);
    setDocument(structuredClone(result.document));
    setEditing(true);
    setTab("list");
    setDirty(false);
  }
  async function open(id: string) {
    if (!allowLeave()) return;
    setLoading(true);
    try {
      receive(await read<Detail>(`${ROOT}/${id}`));
    } catch (e: any) {
      toast({
        title: "No se pudo abrir el costeo",
        description: parseApiErrorPayload(e)?.error || e.message,
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }
  function newCosting(builtin?: (typeof COSTING_BUILTINS)[number]) {
    if (!allowLeave()) return;
    const doc = emptyCosting();
    if (builtin && catalog.data) {
      doc.title = builtin.name;
      doc.kind = builtin.kind;
      doc.saleUnit = builtin.kind === "package" ? "package" : "person";
      doc.lines = catalog.data.items
        .filter(
          (i) =>
            i.active &&
            builtin.categories.some(
              (k) => i.categoryId === `costing:category:${k}`,
            ) &&
            catalog.data!.categories.some(
              (c) => c.id === i.categoryId && c.active,
            ),
        )
        .map((i) => ({
          ...i,
          key: crypto.randomUUID(),
          categoryName: catalog.data!.categories.find(
            (c) => c.id === i.categoryId,
          )!.name,
          catalogItemId: i.id,
        }))
        .map(
          ({ id: _id, active: _active, version: _version, ...line }: any) =>
            line,
        );
    }
    setDocument(doc);
    setDetail(null);
    setShownVersion(0);
    setHistoricalTotals(null);
    setEditing(true);
    setTab("list");
    setDirty(true);
  }
  function save() {
    writer.mutate({
      method: detail ? "PUT" : "POST",
      path: detail ? `${ROOT}/${detail.id}` : ROOT,
      data: { expectedVersion: detail?.version || 0, document },
      done: (result) => {
        receive(result);
        void openFresh(result.id);
      },
    });
  }
  async function openFresh(id: string) {
    try {
      const current = await read<Detail>(`${ROOT}/${id}`);
      setDetail(current);
    } catch {
      /* The saved result remains visible; history can be refreshed explicitly. */
    }
  }
  function duplicate(asTemplate = false) {
    if (!detail) return;
    const title = window.prompt(
      asTemplate ? "Nombre de la nueva plantilla" : "Nombre del nuevo costeo",
      `${document.title} — copia`,
    );
    if (!title?.trim()) return;
    writer.mutate({
      method: "POST",
      path: `${ROOT}/${detail.id}/duplicate`,
      data: {
        sourceVersion: shownVersion,
        title: title.trim(),
        isTemplate: asTemplate,
      },
      done: receive,
    });
  }
  async function history(version: number) {
    if (!detail || !allowLeave()) return;
    if (version === detail.version) return open(detail.id);
    setLoading(true);
    try {
      const saved = await read<Detail>(
        `${ROOT}/${detail.id}/versions/${version}`,
      );
      setDocument(saved.document);
      setShownVersion(version);
      setHistoricalTotals(saved.totals);
      setDirty(false);
    } catch {
      toast({
        title: "No se pudo consultar esa versión",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }
  function addRow() {
    const category = catalog.data?.categories.find(
        (c) => c.id === addCategory && c.active,
      ),
      item = catalog.data?.items.find((i) => i.id === addItem && i.active);
    if (
      !category ||
      (!item && !freeName.trim()) ||
      document.lines.length >= 200
    )
      return;
    const fields = item
      ? {
          name: item.name,
          mode: item.mode,
          quantity: item.quantity,
          multiplier: item.multiplier,
          unit: item.unit,
          unitCost: item.unitCost,
          taxTreatment: item.taxTreatment,
          costVatPercent: item.costVatPercent,
        }
      : {
          name: freeName.trim(),
          mode: "quantity" as const,
          quantity: "1",
          multiplier: "1",
          unit: "unidad",
          unitCost: null,
          taxTreatment: "effective" as const,
          costVatPercent: "21",
        };
    update("lines", [
      ...document.lines,
      {
        ...fields,
        key: crypto.randomUUID(),
        categoryId: category.id,
        categoryName:
          document.lines.find((line) => line.categoryId === category.id)
            ?.categoryName || category.name,
        catalogItemId: item?.id || null,
      },
    ]);
    setAddOpen(false);
    setFreeName("");
  }
  function editCatalogItem(item?: CostingCatalogItem) {
    setItemEdit(
      item || {
        name: "",
        categoryId: catalog.data?.categories.find((c) => c.active)?.id || "",
        mode: "quantity",
        quantity: "1",
        multiplier: "1",
        unit: "unidad",
        unitCost: null,
        taxTreatment: "effective",
        costVatPercent: "21",
        active: true,
        version: 0,
      },
    );
  }
  const catalogError = catalog.isError ? (
    <p role="alert">
      No se pudo consultar el catálogo.{" "}
      <Button variant="outline" onClick={() => catalog.refetch()}>
        Reintentar
      </Button>
    </p>
  ) : null;
  return (
    <div className="p-4 md:p-6 space-y-5 max-w-[1600px] mx-auto">
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex gap-2 items-center">
            <Calculator className="h-6 w-6" />
            Costeador
          </h1>
          <p className="text-muted-foreground text-sm">
            Costeos independientes de eventos, paquetes y cenas especiales · ARS
          </p>
        </div>
        <Button asChild variant="outline">
          <Link href="/presupuestos">Ir a Presupuestos</Link>
        </Button>
      </div>
      {uncertain && (
        <div role="alert" className="border rounded-lg p-3 bg-muted">
          Hay un envío sin confirmar. Reintentarlo conserva el mismo
          identificador y evita duplicados.{" "}
          <Button
            onClick={() => writer.mutate(undefined)}
            disabled={writer.isPending}
          >
            Reintentar guardado pendiente
          </Button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant={tab === "list" && !editing ? "default" : "outline"}
          onClick={() => {
            if (allowLeave()) {
              setEditing(false);
              setDirty(false);
              setTab("list");
            }
          }}
        >
          Mis costeos y plantillas
        </Button>
        <Button
          variant={tab === "catalog" ? "default" : "outline"}
          onClick={() => {
            if (allowLeave()) {
              setDirty(false);
              setEditing(false);
              setTab("catalog");
            }
          }}
        >
          Catálogo de costeo
        </Button>
      </div>
      {loading && <p role="status">Consultando costeo…</p>}
      {tab === "list" && !editing && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <Input
              aria-label="Buscar costeos"
              placeholder="Buscar por nombre"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="max-w-sm"
            />
            <label className="flex gap-2 items-center text-sm">
              <input
                type="checkbox"
                checked={templates}
                onChange={(e) => {
                  setTemplates(e.target.checked);
                  setPage(1);
                }}
              />
              Solo plantillas
            </label>
            <label className="flex gap-2 items-center text-sm">
              <input
                type="checkbox"
                checked={archived}
                onChange={(e) => {
                  setArchived(e.target.checked);
                  setPage(1);
                }}
              />
              Archivados
            </label>
            {canManage && (
              <Button onClick={() => newCosting()} disabled={uncertain}>
                <Plus className="h-4 w-4 mr-1" />
                Nuevo costeo
              </Button>
            )}
          </div>
          {canManage && (
            <div className="flex gap-2 flex-wrap">
              {COSTING_BUILTINS.map((t) => (
                <Button
                  key={t.name}
                  variant="outline"
                  onClick={() => newCosting(t)}
                  disabled={!catalog.data || uncertain}
                >
                  Desde plantilla: {t.name}
                </Button>
              ))}
            </div>
          )}
          {catalogError}
          {list.isError ? (
            <p role="alert">
              No se pudo consultar la lista.{" "}
              <Button onClick={() => list.refetch()}>Reintentar</Button>
            </p>
          ) : list.isLoading ? (
            <p>Cargando costeos…</p>
          ) : (
            <div className="border rounded-lg overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Costeo</TableHead>
                    <TableHead>Estado</TableHead>
                    <TableHead>Total / por persona</TableHead>
                    <TableHead>Precio elegido</TableHead>
                    <TableHead>Última versión</TableHead>
                    <TableHead>Acción</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {list.data?.items.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell>
                        <strong>{c.title}</strong>
                        {c.is_template && (
                          <span className="block text-xs text-muted-foreground">
                            Plantilla
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        {c.status === "ready"
                          ? "Listo"
                          : c.status === "archived"
                            ? "Archivado"
                            : "Borrador"}
                      </TableCell>
                      <TableCell>
                        {money(c.totals.costCents)}
                        <span className="block text-xs text-muted-foreground">
                          {c.totals.complete
                            ? `${money(c.totals.costPerPersonCents)} por persona`
                            : "Costos pendientes"}
                        </span>
                      </TableCell>
                      <TableCell>
                        {c.totals.complete
                          ? money(c.totals.finalPriceCents)
                          : "A completar"}
                        <span className="block text-xs text-muted-foreground">
                          {c.sale_unit === "person"
                            ? "por persona"
                            : c.sale_unit === "package"
                              ? "por paquete"
                              : c.sale_unit === "event"
                                ? "evento completo"
                                : "por unidad de venta"}
                        </span>
                      </TableCell>
                      <TableCell>
                        v{c.version} · {formatDisplayDateTime(c.updated_at)}
                        <span className="block text-xs text-muted-foreground">
                          {c.updated_by_name}
                        </span>
                      </TableCell>
                      <TableCell>
                        <Button
                          variant="outline"
                          onClick={() => open(c.id)}
                          disabled={loading}
                        >
                          Abrir
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {!list.data?.items.length && (
                <p className="p-6 text-muted-foreground">
                  Todavía no hay{" "}
                  {templates ? "plantillas guardadas" : "costeos"} en esta
                  vista.
                </p>
              )}
            </div>
          )}
          <div className="flex gap-3 items-center text-sm">
            <Button
              variant="outline"
              disabled={page === 1}
              onClick={() => setPage((p) => p - 1)}
            >
              Anterior
            </Button>
            <span>
              Página {page} · {list.data?.total || 0} registros
            </span>
            <Button
              variant="outline"
              disabled={!list.data || page * 25 >= list.data.total}
              onClick={() => setPage((p) => p + 1)}
            >
              Siguiente
            </Button>
          </div>
        </>
      )}
      {tab === "list" && editing && (
        <>
          <div className="flex flex-wrap gap-2 items-center">
            <Button
              variant="outline"
              onClick={() => {
                if (allowLeave()) {
                  setEditing(false);
                  setDirty(false);
                }
              }}
            >
              <ArrowLeft className="h-4 w-4 mr-1" />
              Volver
            </Button>
            {detail && (
              <>
                <span className="text-sm">Versión {shownVersion}</span>
                <select
                  className={selectStyle + " max-w-sm"}
                  aria-label="Historial de versiones"
                  value={shownVersion}
                  disabled={loading || writer.isPending || uncertain}
                  onChange={(e) => history(Number(e.target.value))}
                >
                  {detail.history.map((v) => (
                    <option key={v.version} value={v.version}>
                      v{v.version} · {formatDisplayDateTime(v.created_at)} ·{" "}
                      {v.actor_name}
                    </option>
                  ))}
                </select>
                <Button variant="outline" onClick={() => open(detail.id)}>
                  Actualizar
                </Button>
                {canManage && (
                  <>
                    <Button
                      variant="outline"
                      onClick={() => duplicate(false)}
                      disabled={writer.isPending || dirty || uncertain}
                    >
                      <Copy className="h-4 w-4 mr-1" />
                      Duplicar
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => duplicate(true)}
                      disabled={writer.isPending || dirty || uncertain}
                    >
                      Guardar copia como plantilla
                    </Button>
                  </>
                )}
              </>
            )}
            {writable && (
              <Button onClick={save} disabled={writer.isPending || !totals}>
                <Save className="h-4 w-4 mr-1" />
                {writer.isPending ? "Guardando…" : "Guardar nueva versión"}
              </Button>
            )}
            {dirty && (
              <span className="text-sm text-muted-foreground">
                Cambios sin guardar
              </span>
            )}
          </div>
          {historical && (
            <p role="status" className="rounded-lg border p-3">
              Estás consultando una versión anterior conservada. Podés
              duplicarla para trabajar sobre una copia independiente.
            </p>
          )}
          <fieldset
            disabled={!writable || writer.isPending}
            className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 border rounded-lg p-4"
          >
            <Field label="Nombre del costeo">
              <Input
                aria-label="Nombre del costeo"
                value={document.title}
                maxLength={180}
                onChange={(e) => update("title", e.target.value)}
              />
            </Field>
            <Field label="Tipo">
              <select
                className={selectStyle}
                value={document.kind}
                onChange={(e) => update("kind", e.target.value as any)}
              >
                <option value="event">Evento</option>
                <option value="dinner">Cena especial</option>
                <option value="package">Paquete</option>
              </select>
            </Field>
            <Field label="Invitados">
              <NumberInput
                label="Invitados"
                value={document.people}
                step="1"
                min="1"
                onChange={(v) => update("people", Number(v))}
              />
            </Field>
            <Field label="Precio expresado">
              <select
                className={selectStyle}
                value={document.saleUnit}
                onChange={(e) => update("saleUnit", e.target.value as any)}
              >
                <option value="person">Por persona</option>
                <option value="package">Por paquete</option>
                <option value="event">Evento completo</option>
              </select>
            </Field>
            {document.saleUnit === "package" && (
              <Field label="Paquetes a vender">
                <NumberInput
                  label="Paquetes a vender"
                  value={document.saleQuantity}
                  step="1"
                  min="1"
                  onChange={(v) => update("saleQuantity", Number(v))}
                />
              </Field>
            )}
            <Field label="Estado">
              <select
                className={selectStyle}
                value={document.status}
                onChange={(e) => update("status", e.target.value as any)}
              >
                <option value="draft">Borrador</option>
                <option value="ready">Listo</option>
                <option value="archived">Archivado</option>
              </select>
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={document.isTemplate}
                onChange={(e) => update("isTemplate", e.target.checked)}
              />
              Es una plantilla reutilizable
            </label>
          </fieldset>
          {calculationError && (
            <p role="alert" className="text-destructive">
              {calculationError}
            </p>
          )}
          <div className="grid sm:grid-cols-3 gap-3" aria-live="polite">
            {[
              [
                "Costo total",
                totals
                  ? money(totals.costCents) +
                    (totals.pending ? " + pendientes" : "")
                  : "A completar",
              ],
              [
                "Costo por persona",
                totals?.complete
                  ? money(totals.costPerPersonCents)
                  : "A completar",
              ],
              [
                `Precio sugerido por ${unitName} · IVA incluido`,
                totals?.complete
                  ? money(totals.suggestedPriceCents)
                  : "A completar",
              ],
            ].map(([name, value]) => (
              <Card key={name}>
                <CardContent className="p-4">
                  <p className="text-sm text-muted-foreground">{name}</p>
                  <p
                    className="text-xl font-semibold tabular-nums"
                    data-testid={
                      name === "Costo total" ? "costing-total" : undefined
                    }
                  >
                    {value}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>
          <div className="grid xl:grid-cols-[minmax(0,1fr)_320px] gap-4 items-start">
            <div className="min-w-0 space-y-3">
              <div className="flex justify-between gap-3 items-center">
                <h2 className="font-semibold">Categorías e insumos</h2>
                {writable && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setAddCategory(
                        catalog.data?.categories.find((c) => c.active)?.id ||
                          "",
                      );
                      setAddItem("");
                      setAddOpen(true);
                    }}
                    disabled={
                      writer.isPending ||
                      !catalog.data ||
                      document.lines.length >= 200
                    }
                  >
                    <Plus className="h-4 w-4 mr-1" />
                    Agregar ítem
                  </Button>
                )}
              </div>
              {catalogError}
              {[...new Set(document.lines.map((l) => l.categoryId))].map(
                (id, index) => {
                  const group = totals?.categories.find((c) => c.id === id),
                    lines = document.lines.filter((l) => l.categoryId === id);
                  return (
                    <details
                      key={id}
                      open={index === 0}
                      className="border rounded-lg overflow-hidden"
                    >
                      <summary className="p-3 bg-muted/50 flex flex-wrap gap-2 justify-between cursor-pointer">
                        <span className="font-medium">
                          {lines[0].categoryName} ({lines.length})
                        </span>
                        <span className="text-sm tabular-nums">
                          {group
                            ? `${money(group.costCents)} · ${money(group.perPersonCents)} / persona${group.pending ? " · pendientes" : ""}`
                            : "A completar"}
                        </span>
                      </summary>
                      <fieldset
                        disabled={!writable || writer.isPending}
                        className="overflow-x-auto"
                      >
                        <Table className="min-w-[850px]">
                          <TableHeader>
                            <TableRow>
                              <TableHead>Ítem / modo</TableHead>
                              <TableHead>Cantidad</TableHead>
                              <TableHead>Jornadas / factor</TableHead>
                              <TableHead>Costo unitario · ARS</TableHead>
                              <TableHead>IVA del costo</TableHead>
                              <TableHead>Total efectivo</TableHead>
                              <TableHead>Quitar</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {lines.map((l) => (
                              <TableRow key={l.key}>
                                <TableCell className="min-w-[170px]">
                                  <Input
                                    aria-label={`Nombre de ${l.name}`}
                                    value={l.name}
                                    maxLength={160}
                                    onChange={(e) =>
                                      setLine(l.key, { name: e.target.value })
                                    }
                                  />
                                  <select
                                    aria-label={`Modo de ${l.name}`}
                                    className={selectStyle + " mt-1"}
                                    value={l.mode}
                                    onChange={(e) =>
                                      setLine(l.key, {
                                        mode: e.target.value as any,
                                        ...(e.target.value === "fixed"
                                          ? { quantity: "1", multiplier: "1" }
                                          : {}),
                                      })
                                    }
                                  >
                                    {modeOptions.map(([key, label]) => (
                                      <option key={key} value={key}>
                                        {label}
                                      </option>
                                    ))}
                                  </select>
                                  {l.mode === "per_person" && (
                                    <span className="text-xs text-muted-foreground">
                                      × {document.people} invitados
                                    </span>
                                  )}
                                </TableCell>
                                <TableCell>
                                  <NumberInput
                                    label={`Cantidad de ${l.name}`}
                                    value={l.quantity}
                                    step="0.0001"
                                    onChange={(v) =>
                                      setLine(l.key, { quantity: v })
                                    }
                                    disabled={l.mode === "fixed"}
                                  />
                                </TableCell>
                                <TableCell>
                                  <NumberInput
                                    label={`Factor de ${l.name}`}
                                    value={l.multiplier}
                                    step="0.0001"
                                    onChange={(v) =>
                                      setLine(l.key, { multiplier: v })
                                    }
                                    disabled={l.mode === "fixed"}
                                  />
                                  <Input
                                    className="mt-1"
                                    aria-label={`Unidad de ${l.name}`}
                                    placeholder="jornadas, noches…"
                                    value={l.unit}
                                    onChange={(e) =>
                                      setLine(l.key, { unit: e.target.value })
                                    }
                                  />
                                </TableCell>
                                <TableCell className="min-w-[130px]">
                                  <NumberInput
                                    label={`Costo de ${l.name}`}
                                    value={l.unitCost ?? ""}
                                    onChange={(v) =>
                                      setLine(l.key, {
                                        unitCost: v === "" ? null : v,
                                      })
                                    }
                                  />
                                  {l.unitCost === null && (
                                    <span className="text-xs text-destructive">
                                      A completar
                                    </span>
                                  )}
                                </TableCell>
                                <TableCell className="min-w-[180px]">
                                  <select
                                    aria-label={`Tratamiento IVA de ${l.name}`}
                                    className={selectStyle}
                                    value={l.taxTreatment}
                                    onChange={(e) =>
                                      setLine(l.key, {
                                        taxTreatment: e.target.value as any,
                                      })
                                    }
                                  >
                                    {Object.entries(COSTING_TAX).map(
                                      ([key, name]) => (
                                        <option key={key} value={key}>
                                          {name}
                                        </option>
                                      ),
                                    )}
                                  </select>
                                  {l.taxTreatment === "recoverable" && (
                                    <NumberInput
                                      label={`IVA recuperable de ${l.name}`}
                                      value={l.costVatPercent}
                                      onChange={(v) =>
                                        setLine(l.key, { costVatPercent: v })
                                      }
                                    />
                                  )}
                                </TableCell>
                                <TableCell className="tabular-nums whitespace-nowrap">
                                  {l.unitCost === null
                                    ? "A completar"
                                    : totals
                                      ? money(
                                          totals.lines.find(
                                            (r) => r.key === l.key,
                                          )!.costCents,
                                        )
                                      : "Revisar"}
                                </TableCell>
                                <TableCell>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    aria-label={`Quitar ${l.name}`}
                                    onClick={() =>
                                      update(
                                        "lines",
                                        document.lines.filter(
                                          (r) => r.key !== l.key,
                                        ),
                                      )
                                    }
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </fieldset>
                    </details>
                  );
                },
              )}
              {!document.lines.length && (
                <p className="p-5 border rounded-lg text-muted-foreground">
                  Agregá ítems habituales o libres para comenzar.
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                0 indica un costo confirmado sin cargo. Vacío indica pendiente.
                Los importes de este costeo se conservan aunque cambie el
                catálogo.
              </p>
              <Field label="Notas internas">
                <Textarea
                  disabled={!writable || writer.isPending}
                  value={document.notes}
                  onChange={(e) => update("notes", e.target.value)}
                  maxLength={5000}
                />
              </Field>
            </div>
            <aside className="space-y-4">
              <fieldset
                disabled={!writable || writer.isPending}
                className="border rounded-lg p-4 space-y-3"
              >
                <h2 className="font-semibold">Precio de venta</h2>
                <Field label="Criterio">
                  <select
                    aria-label="Criterio de precio"
                    className={selectStyle}
                    value={document.pricingMode}
                    onChange={(e) => {
                      update("pricingMode", e.target.value as any);
                      update("target", "0");
                    }}
                  >
                    <option value="profit">
                      Ganancia fija por unidad de venta
                    </option>
                    <option value="markup">Recargo sobre costo (%)</option>
                    <option value="margin">Margen sobre venta neta (%)</option>
                  </select>
                </Field>
                <Field
                  label={
                    document.pricingMode === "profit"
                      ? `Ganancia deseada por ${unitName} · ARS`
                      : "Porcentaje deseado"
                  }
                >
                  <NumberInput
                    label="Objetivo de precio"
                    value={document.target}
                    onChange={(v) => update("target", v)}
                  />
                </Field>
                <Field label="IVA de venta (%)">
                  <NumberInput
                    label="IVA de venta"
                    value={document.saleVatPercent}
                    onChange={(v) => update("saleVatPercent", v)}
                  />
                </Field>
                <label className="flex gap-2 items-center text-sm">
                  <input
                    type="checkbox"
                    checked={document.manualFinalPrice !== null}
                    onChange={(e) =>
                      update(
                        "manualFinalPrice",
                        e.target.checked
                          ? ((totals?.suggestedPriceCents || 0) / 100).toFixed(
                              2,
                            )
                          : null,
                      )
                    }
                  />
                  Elegir precio final manual
                </label>
                {document.manualFinalPrice !== null && (
                  <Field label={`Precio final por ${unitName} · IVA incluido`}>
                    <NumberInput
                      label="Precio final manual"
                      value={document.manualFinalPrice}
                      onChange={(v) => update("manualFinalPrice", v)}
                    />
                  </Field>
                )}
              </fieldset>
              <Card>
                <CardContent className="p-4 space-y-3">
                  <h2 className="font-semibold">Resultado al precio elegido</h2>
                  {totals?.complete ? (
                    <div className="space-y-2 text-sm" aria-live="polite">
                      {[
                        [
                          `Precio por ${unitName}`,
                          money(totals.finalPriceCents),
                        ],
                        ["Venta total con IVA", money(totals.grossSaleCents)],
                        ["IVA de venta", money(totals.saleVatCents)],
                        ["Venta neta", money(totals.netSaleCents)],
                        ["Costo efectivo total", money(totals.costCents)],
                        ["Ganancia estimada total", money(totals.profitCents)],
                        [
                          `Ganancia estimada por ${unitName}`,
                          money(totals.profitPerUnitCents),
                        ],
                        [
                          "Margen sobre venta neta",
                          totals.marginPercent === null
                            ? "Sin venta neta"
                            : `${totals.marginPercent.toLocaleString("es-AR")}%`,
                        ],
                        [
                          `Mínimo por ${unitName} para cubrir costos`,
                          money(totals.minimumPriceCents),
                        ],
                      ].map(([name, value]) => (
                        <div key={name} className="flex justify-between gap-2">
                          <span>{name}</span>
                          <strong className="tabular-nums whitespace-nowrap">
                            {value}
                          </strong>
                        </div>
                      ))}
                      {totals.profitCents < 0 && (
                        <p className="text-destructive" role="alert">
                          El precio elegido no cubre los costos cargados.
                        </p>
                      )}
                      {document.manualFinalPrice !== null &&
                        totals.finalPriceCents < totals.suggestedPriceCents &&
                        totals.profitCents >= 0 && (
                          <p className="text-muted-foreground">
                            El precio manual deja una ganancia menor que la
                            buscada.
                          </p>
                        )}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      Completá los costos para conocer el resultado. Los
                      importes pendientes no se consideran costo cero.
                    </p>
                  )}
                </CardContent>
              </Card>
            </aside>
          </div>
        </>
      )}
      {tab === "catalog" && (
        <>
          <div>
            <h2 className="text-lg font-semibold">Catálogo de costeo</h2>
            <p className="text-sm text-muted-foreground">
              Categorías e insumos con costos de referencia propios. Cada costeo
              conserva una copia de los valores utilizados. El IVA recuperable
              solo se descuenta cuando el importe ingresado lo incluye y
              corresponde recuperarlo.
            </p>
          </div>
          {catalogError}
          {catalog.isLoading && <p>Cargando catálogo…</p>}
          {canCatalog && (
            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() =>
                  setCategoryEdit({ name: "", active: true, version: 0 })
                }
                disabled={uncertain}
              >
                Nueva categoría
              </Button>
              <Button
                onClick={() => editCatalogItem()}
                disabled={!catalog.data || uncertain}
              >
                Nuevo ítem habitual
              </Button>
            </div>
          )}
          {catalog.data?.categories.map((category) => (
            <details
              key={category.id}
              className="border rounded-lg"
              open={category.id.endsWith(":food")}
            >
              <summary className="p-3 bg-muted/50 font-medium">
                {category.name}
                {!category.active && " · Inactiva"}
              </summary>
              <div className="p-3 space-y-3">
                {canCatalog && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={uncertain}
                    onClick={() => setCategoryEdit(category)}
                  >
                    Editar categoría
                  </Button>
                )}
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Ítem</TableHead>
                        <TableHead>Modo</TableHead>
                        <TableHead>Costo de referencia</TableHead>
                        <TableHead>IVA del costo</TableHead>
                        <TableHead>Estado</TableHead>
                        {canCatalog && <TableHead>Editar</TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {catalog
                        .data!.items.filter((i) => i.categoryId === category.id)
                        .map((item) => (
                          <TableRow key={item.id}>
                            <TableCell>{item.name}</TableCell>
                            <TableCell>{COSTING_MODES[item.mode]}</TableCell>
                            <TableCell>
                              {item.unitCost === null
                                ? "A completar"
                                : money(
                                    Math.round(Number(item.unitCost) * 100),
                                  )}
                            </TableCell>
                            <TableCell>
                              {COSTING_TAX[item.taxTreatment]}
                              {item.taxTreatment === "recoverable"
                                ? ` · ${item.costVatPercent}%`
                                : ""}
                            </TableCell>
                            <TableCell>
                              {item.active ? "Activo" : "Inactivo"}
                            </TableCell>
                            {canCatalog && (
                              <TableCell>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={uncertain}
                                  onClick={() => editCatalogItem(item)}
                                >
                                  Editar
                                </Button>
                              </TableCell>
                            )}
                          </TableRow>
                        ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            </details>
          ))}
        </>
      )}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Agregar un ítem al costeo</DialogTitle>
          </DialogHeader>
          <Field label="Categoría">
            <select
              aria-label="Categoría del nuevo ítem"
              className={selectStyle}
              value={addCategory}
              onChange={(e) => {
                setAddCategory(e.target.value);
                setAddItem("");
              }}
            >
              {catalog.data?.categories
                .filter((c) => c.active)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Ítem">
            <select
              aria-label="Ítem del catálogo"
              className={selectStyle}
              value={addItem}
              onChange={(e) => setAddItem(e.target.value)}
            >
              <option value="">Ítem libre</option>
              {catalog.data?.items
                .filter((i) => i.active && i.categoryId === addCategory)
                .map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
            </select>
          </Field>
          {!addItem && (
            <Field label="Nombre del ítem libre">
              <Input
                aria-label="Nombre del ítem libre"
                value={freeName}
                maxLength={160}
                onChange={(e) => setFreeName(e.target.value)}
              />
            </Field>
          )}
          <DialogFooter>
            <Button
              onClick={addRow}
              disabled={!addCategory || (!addItem && !freeName.trim())}
            >
              Agregar al costeo
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={categoryEdit !== null}
        onOpenChange={(open) => {
          if (!open && !writer.isPending) setCategoryEdit(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {categoryEdit?.id ? "Editar categoría" : "Nueva categoría"}
            </DialogTitle>
          </DialogHeader>
          <Field label="Nombre">
            <Input
              aria-label="Nombre de categoría"
              value={categoryEdit?.name || ""}
              maxLength={100}
              onChange={(e) =>
                setCategoryEdit((c) => ({ ...c, name: e.target.value }))
              }
            />
          </Field>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={categoryEdit?.active ?? true}
              onChange={(e) =>
                setCategoryEdit((c) => ({ ...c, active: e.target.checked }))
              }
            />
            Activa para nuevos ítems
          </label>
          <DialogFooter>
            <Button
              disabled={
                writer.isPending || !categoryEdit?.name?.trim() || uncertain
              }
              onClick={() =>
                writer.mutate({
                  method: categoryEdit?.id ? "PATCH" : "POST",
                  path: `${ROOT}/catalog/categories${categoryEdit?.id ? "/" + categoryEdit.id : ""}`,
                  data: {
                    expectedVersion: categoryEdit?.version || 0,
                    name: categoryEdit!.name,
                    active: categoryEdit!.active,
                  },
                  done: () => setCategoryEdit(null),
                })
              }
            >
              Guardar categoría
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={itemEdit !== null}
        onOpenChange={(open) => {
          if (!open && !writer.isPending) setItemEdit(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {itemEdit?.id ? "Editar ítem habitual" : "Nuevo ítem habitual"}
            </DialogTitle>
          </DialogHeader>
          {itemEdit && (
            <fieldset
              disabled={writer.isPending || uncertain}
              className="grid gap-3"
            >
              <Field label="Nombre">
                <Input
                  aria-label="Nombre del ítem habitual"
                  value={itemEdit.name || ""}
                  onChange={(e) =>
                    setItemEdit((i) => ({ ...i, name: e.target.value }))
                  }
                />
              </Field>
              <Field label="Categoría">
                <select
                  className={selectStyle}
                  value={itemEdit.categoryId}
                  onChange={(e) =>
                    setItemEdit((i) => ({ ...i, categoryId: e.target.value }))
                  }
                >
                  {catalog.data?.categories
                    .filter((c) => c.active || c.id === itemEdit.categoryId)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {!c.active && " (inactiva)"}
                      </option>
                    ))}
                </select>
              </Field>
              <Field label="Modo de cálculo">
                <select
                  className={selectStyle}
                  value={itemEdit.mode}
                  onChange={(e) =>
                    setItemEdit((i) => ({
                      ...i,
                      mode: e.target.value as any,
                      ...(e.target.value === "fixed"
                        ? { quantity: "1", multiplier: "1" }
                        : {}),
                    }))
                  }
                >
                  {modeOptions.map(([key, name]) => (
                    <option key={key} value={key}>
                      {name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Costo unitario de referencia · ARS">
                <NumberInput
                  label="Costo de referencia"
                  value={itemEdit.unitCost ?? ""}
                  onChange={(v) =>
                    setItemEdit((i) => ({
                      ...i,
                      unitCost: v === "" ? null : v,
                    }))
                  }
                />
              </Field>
              {itemEdit.mode !== "fixed" && (
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Cantidad inicial">
                    <NumberInput
                      label="Cantidad inicial"
                      value={itemEdit.quantity || ""}
                      step="0.0001"
                      onChange={(v) =>
                        setItemEdit((i) => ({ ...i, quantity: v }))
                      }
                    />
                  </Field>
                  <Field label="Jornadas / factor inicial">
                    <NumberInput
                      label="Factor inicial"
                      value={itemEdit.multiplier || ""}
                      step="0.0001"
                      onChange={(v) =>
                        setItemEdit((i) => ({ ...i, multiplier: v }))
                      }
                    />
                  </Field>
                </div>
              )}
              <Field label="Unidad del factor (ej.: noches, jornadas)">
                <Input
                  value={itemEdit.unit || ""}
                  onChange={(e) =>
                    setItemEdit((i) => ({ ...i, unit: e.target.value }))
                  }
                />
              </Field>
              <Field label="IVA del costo">
                <select
                  className={selectStyle}
                  value={itemEdit.taxTreatment}
                  onChange={(e) =>
                    setItemEdit((i) => ({
                      ...i,
                      taxTreatment: e.target.value as any,
                    }))
                  }
                >
                  {Object.entries(COSTING_TAX).map(([key, name]) => (
                    <option key={key} value={key}>
                      {name}
                    </option>
                  ))}
                </select>
              </Field>
              {itemEdit.taxTreatment === "recoverable" && (
                <Field label="IVA incluido recuperable (%)">
                  <NumberInput
                    label="IVA recuperable de referencia"
                    value={itemEdit.costVatPercent || ""}
                    onChange={(v) =>
                      setItemEdit((i) => ({ ...i, costVatPercent: v }))
                    }
                  />
                </Field>
              )}
              <label className="flex gap-2 items-center">
                <input
                  type="checkbox"
                  checked={itemEdit.active ?? true}
                  onChange={(e) =>
                    setItemEdit((i) => ({ ...i, active: e.target.checked }))
                  }
                />
                Activo para nuevos costeos
              </label>
            </fieldset>
          )}
          <DialogFooter>
            <Button
              disabled={
                writer.isPending || uncertain || !itemEdit?.name?.trim()
              }
              onClick={() => {
                const { id, version, ...data } = itemEdit!;
                writer.mutate({
                  method: id ? "PATCH" : "POST",
                  path: `${ROOT}/catalog/items${id ? "/" + id : ""}`,
                  data: { ...data, expectedVersion: version || 0 },
                  done: () => setItemEdit(null),
                });
              }}
            >
              Guardar ítem habitual
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
