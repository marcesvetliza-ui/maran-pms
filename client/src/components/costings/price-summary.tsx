import {
  type CostingDocument,
  type CostingTotals,
  calculateCosting,
} from "@shared/costings";
import {
  costingMoney as money,
  costingSelect,
  CostingField as Field,
  CostingNumber as NumberInput,
} from "./worksheet";
type Update = <K extends keyof CostingDocument>(
  key: K,
  value: CostingDocument[K],
) => void;
export function CostingPriceSummary({
  document,
  totals,
  disabled,
  update,
}: {
  document: CostingDocument;
  totals: CostingTotals | null;
  disabled: boolean;
  update: Update;
}) {
  const unit =
    document.saleUnit === "person"
      ? "persona"
      : document.saleUnit === "package"
        ? "paquete"
        : "evento";
  const complete = totals?.complete === true;
  return (
    <aside
      className="min-w-0 space-y-4 xl:sticky xl:top-4 xl:max-h-[calc(100dvh-6rem)] xl:overflow-y-auto xl:pr-1"
      aria-label="Resumen del costeo"
    >
      <fieldset
        disabled={disabled}
        className="min-w-0 space-y-4 rounded-xl border bg-card p-4 shadow-sm"
      >
        <h2 className="font-semibold">Resumen y precio de venta</h2>
        <div className="flex min-w-0 items-center justify-between gap-3">
          <label htmlFor="costing-people" className="text-sm">
            Cantidad de invitados
          </label>
          <div className="w-24 shrink-0">
            <NumberInput
              id="costing-people"
              label="Invitados"
              min="1"
              step="1"
              value={document.people}
              onChange={(v) => update("people", Number(v))}
            />
          </div>
        </div>
        {document.saleUnit === "package" && (
          <Field label="Paquetes a vender">
            <NumberInput
              label="Paquetes a vender"
              value={document.saleQuantity}
              min="1"
              step="1"
              onChange={(v) => update("saleQuantity", Number(v))}
            />
          </Field>
        )}
        <div className="space-y-1 rounded-lg bg-muted/40 p-3">
          <p className="text-xs text-muted-foreground">Costo por persona</p>
          <p className="break-words text-2xl font-semibold tabular-nums">
            {complete ? money(totals!.costPerPersonCents) : "A completar"}
          </p>
          <p className="flex flex-wrap justify-between gap-x-2 text-xs text-muted-foreground">
            <span>Costo total</span>
            <strong
              className="break-words tabular-nums"
              data-testid="costing-total"
            >
              {totals
                ? money(totals.costCents) +
                  (totals.pending ? " + pendientes" : "")
                : "A completar"}
            </strong>
          </p>
        </div>
        <Field
          label={
            document.pricingMode === "profit"
              ? "Ganancia deseada por " + unit + " · ARS"
              : document.pricingMode === "markup"
                ? "Recargo sobre costo (%)"
                : "Margen sobre venta neta (%)"
          }
        >
          <NumberInput
            label="Objetivo de precio"
            value={document.target}
            onChange={(v) => update("target", v)}
          />
        </Field>
        <div className="flex flex-wrap justify-between gap-x-2 text-sm">
          <span className="text-muted-foreground">
            Precio sugerido por {unit}
          </span>
          <strong className="break-words tabular-nums">
            {complete ? money(totals!.suggestedPriceCents) : "A completar"}
          </strong>
        </div>
        <div className="space-y-2 rounded-lg border border-primary/25 bg-primary/5 p-3">
          <Field label={"Precio final por " + unit + " · IVA incluido"}>
            <NumberInput
              label="Precio final manual"
              value={document.manualFinalPrice ?? ""}
              placeholder={
                complete ? (totals!.suggestedPriceCents / 100).toFixed(2) : ""
              }
              onChange={(v) => update("manualFinalPrice", v === "" ? null : v)}
            />
          </Field>
          <p className="text-xs text-muted-foreground">
            Vacío usa el precio sugerido. Podés redondearlo o ajustarlo.
          </p>
        </div>
        <details>
          <summary className="cursor-pointer text-sm text-muted-foreground">
            Criterio, IVA y unidad de venta
          </summary>
          <div className="mt-3 space-y-3 rounded-lg border bg-muted/20 p-3">
            <Field label="Criterio de precio">
              <select
                aria-label="Criterio de precio"
                className={costingSelect}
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
            <Field label="IVA de venta (%)">
              <NumberInput
                label="IVA de venta"
                value={document.saleVatPercent}
                onChange={(v) => update("saleVatPercent", v)}
              />
            </Field>
            <Field label="Precio expresado">
              <select
                aria-label="Precio expresado"
                className={costingSelect}
                value={document.saleUnit}
                onChange={(e) => update("saleUnit", e.target.value as any)}
              >
                <option value="person">Por persona</option>
                <option value="package">Por paquete</option>
                <option value="event">Evento completo</option>
              </select>
            </Field>
            <p className="text-xs text-muted-foreground">
              El IVA se aplica una sola vez al precio de venta. Recargo sobre
              costo y margen sobre venta neta tienen bases distintas.
            </p>
          </div>
        </details>
      </fieldset>
      <section
        className="min-w-0 space-y-3 rounded-xl bg-primary p-4 text-primary-foreground shadow-sm"
        aria-live="polite"
      >
        <h2 className="text-sm font-semibold">
          Totales del {document.saleUnit === "package" ? "costeo" : "evento"} ·{" "}
          {document.people} personas
        </h2>
        {complete ? (
          <>
            <div className="flex flex-wrap justify-between gap-x-2 border-b border-current/20 pb-3 text-sm">
              <span>Venta total con IVA</span>
              <strong className="break-words tabular-nums">
                {money(totals!.grossSaleCents)}
              </strong>
            </div>
            <div>
              <p className="text-xs opacity-90">
                Ganancia estimada sin IVA de venta
              </p>
              <p className="break-words text-2xl font-semibold tabular-nums">
                {money(totals!.profitCents)}
              </p>
              <p className="text-sm tabular-nums">
                {money(totals!.profitPerUnitCents)} por {unit}
              </p>
            </div>
            <div className="flex flex-wrap justify-between gap-x-2 text-xs">
              <span>Margen sobre venta neta</span>
              <strong>
                {totals!.marginPercent === null
                  ? "Sin venta neta"
                  : totals!.marginPercent.toLocaleString("es-AR") + "%"}
              </strong>
            </div>
          </>
        ) : (
          <p className="text-sm">
            Completá los costos para calcular precio y ganancia. Los importes
            pendientes no se consideran costo cero.
          </p>
        )}
      </section>
      {complete && totals!.profitCents < 0 && (
        <p
          className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
          role="alert"
        >
          El precio elegido no cubre los costos cargados.
        </p>
      )}
      {complete &&
        document.manualFinalPrice !== null &&
        totals!.finalPriceCents < totals!.suggestedPriceCents &&
        totals!.profitCents >= 0 && (
          <p className="text-sm text-muted-foreground">
            El precio elegido deja una ganancia menor que la buscada.
          </p>
        )}
      {totals && (
        <details className="min-w-0 rounded-xl border bg-card p-4">
          <summary className="cursor-pointer text-sm font-medium">
            Desglose de costos y resultados
          </summary>
          <div className="mt-3 space-y-2 text-sm">
            {totals.categories.map((c) => (
              <div
                key={c.id}
                className="flex flex-wrap justify-between gap-x-2"
              >
                <span className="text-muted-foreground">{c.name}</span>
                <strong className="break-words tabular-nums">
                  {money(c.costCents)}
                </strong>
              </div>
            ))}
            {complete && (
              <div className="space-y-2 border-t pt-3">
                {[
                  ["Venta neta", money(totals.netSaleCents)],
                  ["IVA de venta", money(totals.saleVatCents)],
                  ["Costo efectivo total", money(totals.costCents)],
                  ["Precio por " + unit, money(totals.finalPriceCents)],
                  [
                    "Mínimo por " + unit + " para cubrir costos",
                    money(totals.minimumPriceCents),
                  ],
                ].map(([label, value]) => (
                  <div
                    key={label}
                    className="flex flex-wrap justify-between gap-x-2"
                  >
                    <span className="text-muted-foreground">{label}</span>
                    <strong className="break-words tabular-nums">
                      {value}
                    </strong>
                  </div>
                ))}
              </div>
            )}
          </div>
        </details>
      )}
    </aside>
  );
}
export function CostingAttendancePreview({
  document,
  totals,
}: {
  document: CostingDocument;
  totals: CostingTotals | null;
}) {
  if (
    document.saleUnit !== "person" ||
    !totals?.complete ||
    document.people < 2
  )
    return null;
  const people = [
    ...new Set([
      Math.max(1, Math.round(document.people * 0.75)),
      document.people,
      Math.min(100000, Math.round(document.people * 1.25)),
    ]),
  ];
  let scenarios: { people: number; totals: CostingTotals }[];
  try {
    scenarios = people.map((n) => ({
      people: n,
      totals: calculateCosting({
        ...document,
        people: n,
        manualFinalPrice: (totals.finalPriceCents / 100).toFixed(2),
      }),
    }));
  } catch {
    return null;
  }
  return (
    <section
      className="min-w-0 space-y-3 rounded-xl border bg-card p-4"
      aria-label="Simulador de asistencia"
    >
      <div>
        <h2 className="font-semibold">Si cambia la asistencia</h2>
        <p className="text-xs text-muted-foreground">
          Comparación a {money(totals.finalPriceCents)} por persona. Conserva
          los costos fijos y las cantidades de personal; los ítems por persona
          se ajustan a la asistencia. No modifica el costeo guardado.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {scenarios.map((s) => (
          <article
            key={s.people}
            className={
              "min-w-0 space-y-2 rounded-lg border p-3 " +
              (s.people === document.people
                ? "border-primary/40 bg-primary/5"
                : "bg-muted/15")
            }
          >
            <h3 className="text-sm font-medium">
              {s.people} invitados
              {s.people === document.people ? " · Base" : ""}
            </h3>
            <p className="break-words text-lg font-semibold tabular-nums">
              {money(s.totals.costPerPersonCents)}
              <span className="block text-xs font-normal text-muted-foreground">
                Costo por persona
              </span>
            </p>
            <p className="break-words text-xs text-muted-foreground">
              Ganancia estimada total{" "}
              <strong className="block text-sm text-foreground tabular-nums">
                {money(s.totals.profitCents)}
              </strong>
            </p>
          </article>
        ))}
      </div>
    </section>
  );
}
