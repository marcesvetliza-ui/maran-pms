import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  COSTING_MODES,
  COSTING_TAX,
  type CostingDocument,
  type CostingLine,
  type CostingTotals,
} from "@shared/costings";
export const costingMoney = (cents: number) =>
  new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency: "ARS",
    minimumFractionDigits: 2,
  }).format(cents / 100);
export const costingSelect =
  "w-full min-w-0 h-9 rounded-md border border-input bg-background px-2 text-sm";
export function CostingField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="grid min-w-0 gap-1.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}
export function CostingNumber({
  label,
  value,
  onChange,
  disabled = false,
  step = "0.01",
  min = "0",
  placeholder,
  id,
}: {
  id?: string;
  label: string;
  value: string | number;
  onChange: (s: string) => void;
  disabled?: boolean;
  step?: string;
  min?: string;
  placeholder?: string;
}) {
  return (
    <Input
      id={id}
      className="min-w-0 text-right tabular-nums"
      type="number"
      min={min}
      step={step}
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      placeholder={placeholder}
    />
  );
}
const colors = [
  "border-l-rose-300 dark:border-l-rose-700",
  "border-l-amber-300 dark:border-l-amber-700",
  "border-l-sky-300 dark:border-l-sky-700",
  "border-l-teal-300 dark:border-l-teal-700",
  "border-l-violet-300 dark:border-l-violet-700",
];
export function CostingWorksheet({
  document,
  totals,
  disabled,
  setLine,
  remove,
  add,
  canAdd,
}: {
  document: CostingDocument;
  totals: CostingTotals | null;
  disabled: boolean;
  setLine: (key: string, patch: Partial<CostingLine>) => void;
  remove: (key: string) => void;
  add: (categoryId: string) => void;
  canAdd: (categoryId: string) => boolean;
}) {
  const ids = [...new Set(document.lines.map((l) => l.categoryId))];
  return (
    <div className="space-y-4">
      {ids.map((id, index) => {
        const lines = document.lines.filter((l) => l.categoryId === id),
          group = totals?.categories.find((c) => c.id === id),
          modes = [...new Set(lines.map((l) => l.mode))];
        return (
          <section
            key={id}
            aria-label={"Categoría " + lines[0].categoryName}
            className={
              "min-w-0 overflow-hidden rounded-xl border border-l-4 bg-card shadow-sm " +
              colors[index % colors.length]
            }
          >
            <header className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted/25 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-semibold">{lines[0].categoryName}</h3>
                <span className="rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground">
                  {modes.length === 1
                    ? COSTING_MODES[modes[0]]
                    : "Cálculo por ítem"}
                </span>
              </div>
              <div className="text-right text-sm tabular-nums">
                <strong>
                  {group ? costingMoney(group.costCents) : "A completar"}
                </strong>
                <span className="block text-xs text-muted-foreground">
                  {group
                    ? costingMoney(group.perPersonCents) +
                      " por persona" +
                      (group.pending
                        ? " · " + group.pending + " pendiente(s)"
                        : "")
                    : "Total de la categoría"}
                </span>
              </div>
            </header>
            <div className="hidden grid-cols-[minmax(0,1fr)_70px_110px_130px_32px] gap-3 border-b bg-muted/15 px-4 py-2 text-xs font-medium text-muted-foreground md:grid">
              <span>ÍTEM</span>
              <span className="text-right">CANT.</span>
              <span className="text-right">COSTO UNIT.</span>
              <span className="text-right">TOTAL EVENTO</span>
              <span className="sr-only">Quitar</span>
            </div>
            <fieldset disabled={disabled} className="min-w-0 divide-y">
              {lines.map((l) => {
                const result = totals?.lines.find((r) => r.key === l.key);
                return (
                  <div
                    key={l.key}
                    className="grid min-w-0 grid-cols-2 items-start gap-x-3 gap-y-2 p-4 md:grid-cols-[minmax(0,1fr)_70px_110px_130px_32px]"
                  >
                    <div className="col-span-2 min-w-0 md:col-span-1">
                      <Input
                        aria-label={"Nombre de " + l.name}
                        value={l.name}
                        maxLength={160}
                        onChange={(e) =>
                          setLine(l.key, { name: e.target.value })
                        }
                      />
                    </div>
                    <label className="grid min-w-0 gap-1">
                      <span className="text-xs text-muted-foreground md:hidden">
                        Cantidad
                      </span>
                      <CostingNumber
                        label={"Cantidad de " + l.name}
                        value={l.quantity}
                        step="0.0001"
                        disabled={l.mode === "fixed"}
                        onChange={(quantity) => setLine(l.key, { quantity })}
                      />
                    </label>
                    <label className="grid min-w-0 gap-1">
                      <span className="text-xs text-muted-foreground md:hidden">
                        Costo unitario · ARS
                      </span>
                      <CostingNumber
                        label={"Costo de " + l.name}
                        value={l.unitCost ?? ""}
                        onChange={(v) =>
                          setLine(l.key, { unitCost: v === "" ? null : v })
                        }
                      />
                    </label>
                    <div className="min-w-0 pt-1 text-sm md:text-right">
                      <span className="block text-xs text-muted-foreground md:hidden">
                        Total del evento
                      </span>
                      <strong className="block break-words tabular-nums">
                        {l.unitCost === null
                          ? "A completar"
                          : result
                            ? costingMoney(result.costCents)
                            : "Revisar"}
                      </strong>
                      {result && !result.pending && (
                        <span className="block text-xs text-muted-foreground tabular-nums">
                          {costingMoney(
                            Math.round(result.costCents / document.people),
                          )}{" "}
                          / persona
                        </span>
                      )}
                    </div>
                    <Button
                      className="justify-self-end"
                      variant="ghost"
                      size="icon"
                      aria-label={"Quitar " + l.name}
                      onClick={() => remove(l.key)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                    <details className="col-span-2 min-w-0 md:col-span-5">
                      <summary
                        className="w-fit cursor-pointer text-xs text-muted-foreground hover:text-foreground"
                        aria-label={"Ajustes de " + l.name}
                      >
                        {COSTING_MODES[l.mode]}
                        {l.mode === "per_person"
                          ? " · × " + document.people + " invitados"
                          : ""}
                        {l.multiplier !== "1"
                          ? " · factor " + l.multiplier
                          : ""}
                        {l.taxTreatment === "recoverable"
                          ? " · IVA recuperable"
                          : ""}{" "}
                        · Ajustes
                      </summary>
                      <div className="mt-3 grid min-w-0 gap-3 rounded-lg border bg-muted/20 p-3 sm:grid-cols-2">
                        <CostingField label="Modo de cálculo">
                          <select
                            className={costingSelect}
                            aria-label={"Modo de " + l.name}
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
                            {Object.entries(COSTING_MODES).map(
                              ([key, label]) => (
                                <option key={key} value={key}>
                                  {label}
                                </option>
                              ),
                            )}
                          </select>
                        </CostingField>
                        <CostingField label="Jornadas / factor">
                          <CostingNumber
                            label={"Factor de " + l.name}
                            value={l.multiplier}
                            step="0.0001"
                            disabled={l.mode === "fixed"}
                            onChange={(multiplier) =>
                              setLine(l.key, { multiplier })
                            }
                          />
                        </CostingField>
                        <CostingField label="Unidad">
                          <Input
                            aria-label={"Unidad de " + l.name}
                            placeholder="jornadas, noches…"
                            value={l.unit}
                            onChange={(e) =>
                              setLine(l.key, { unit: e.target.value })
                            }
                          />
                        </CostingField>
                        <CostingField label="IVA del costo">
                          <select
                            aria-label={"Tratamiento IVA de " + l.name}
                            className={costingSelect}
                            value={l.taxTreatment}
                            onChange={(e) =>
                              setLine(l.key, {
                                taxTreatment: e.target.value as any,
                              })
                            }
                          >
                            {Object.entries(COSTING_TAX).map(([key, name]) => (
                              <option key={key} value={key}>
                                {name}
                              </option>
                            ))}
                          </select>
                        </CostingField>
                        {l.taxTreatment === "recoverable" && (
                          <CostingField label="IVA recuperable (%)">
                            <CostingNumber
                              label={"IVA recuperable de " + l.name}
                              value={l.costVatPercent}
                              onChange={(costVatPercent) =>
                                setLine(l.key, { costVatPercent })
                              }
                            />
                          </CostingField>
                        )}
                        <p className="text-xs text-muted-foreground sm:col-span-2">
                          {l.mode === "fixed"
                            ? "El importe fijo se suma una sola vez."
                            : "Se multiplica cantidad × factor × costo unitario" +
                              (l.mode === "per_person"
                                ? " × invitados."
                                : ".")}{" "}
                          Los ajustes se aplican solo a este costeo.
                        </p>
                      </div>
                    </details>
                  </div>
                );
              })}
            </fieldset>
            {!disabled && (
              <div className="border-t px-4 py-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-auto min-h-9 max-w-full whitespace-normal text-primary dark:text-sky-300"
                  aria-label={"Agregar ítem en " + lines[0].categoryName}
                  disabled={!canAdd(id)}
                  onClick={() => add(id)}
                >
                  <Plus className="mr-1 h-4 w-4 shrink-0" />
                  Agregar ítem
                </Button>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
