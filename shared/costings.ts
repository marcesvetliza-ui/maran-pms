import { z } from "zod";

export const COSTINGS = {
  view: "sidebar:/presupuestos/costeos",
  manage: "api:costings:manage",
  catalog: "api:costings:catalog",
} as const;
export const COSTING_ROOT = "/api/costings";
export const COSTING_MODES = {
  per_person: "Por persona",
  fixed: "Fijo total",
  quantity: "Cantidad × costo unitario",
} as const;
export const COSTING_TAX = {
  effective: "Costo efectivo (sin descontar IVA)",
  recoverable: "Importe con IVA recuperable incluido",
} as const;
const money = z
  .string()
  .regex(
    /^\d{1,9}(?:\.\d{1,2})?$/,
    "Ingresá un importe positivo o cero, con hasta dos decimales",
  );
const quantity = z
  .string()
  .regex(
    /^\d{1,6}(?:\.\d{1,4})?$/,
    "Cantidad inválida (hasta cuatro decimales)",
  );
const percent = z
  .string()
  .regex(/^\d{1,4}(?:\.\d{1,2})?$/)
  .refine((v) => Number(v) <= 100, "El IVA debe estar entre 0 y 100%");
const id = z.string().trim().min(1).max(100);
export const costingItemFields = z
  .object({
    name: z.string().trim().min(1, "Indicá el nombre del ítem").max(160),
    mode: z.enum(["per_person", "fixed", "quantity"]),
    quantity: quantity.default("1"),
    multiplier: quantity.default("1"),
    unit: z.string().trim().max(60).default("unidad"),
    unitCost: money.nullable(),
    taxTreatment: z.enum(["effective", "recoverable"]).default("effective"),
    costVatPercent: percent.default("21"),
  })
  .strict();
export const costingLineSchema = costingItemFields
  .extend({
    key: id,
    categoryId: id,
    categoryName: z.string().trim().min(1).max(100),
    catalogItemId: id.nullable().default(null),
  })
  .strict();
export const costingDocumentSchema = z
  .object({
    title: z.string().trim().min(1, "Indicá el nombre del costeo").max(180),
    kind: z.enum(["event", "dinner", "package"]),
    isTemplate: z.boolean().default(false),
    status: z.enum(["draft", "ready", "archived"]).default("draft"),
    people: z.number().int().min(1).max(100000),
    saleUnit: z.enum(["person", "package", "event"]),
    saleQuantity: z.number().int().min(1).max(100000).default(1),
    pricingMode: z.enum(["profit", "markup", "margin"]).default("profit"),
    target: money.default("0"),
    saleVatPercent: percent.default("21"),
    manualFinalPrice: money.nullable().default(null),
    notes: z.string().trim().max(5000).default(""),
    lines: z.array(costingLineSchema).max(200),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (new Set(d.lines.map((l) => l.key)).size !== d.lines.length)
      ctx.addIssue({
        code: "custom",
        path: ["lines"],
        message: "Hay identificadores de renglón repetidos",
      });
    if (d.pricingMode === "margin" && Number(d.target) >= 100)
      ctx.addIssue({
        code: "custom",
        path: ["target"],
        message: "El margen sobre venta debe ser menor al 100%",
      });
    if (d.pricingMode === "markup" && Number(d.target) > 1000)
      ctx.addIssue({
        code: "custom",
        path: ["target"],
        message: "El recargo máximo es 1000%",
      });
    for (const [i, l] of d.lines.entries())
      if (
        l.mode === "fixed" &&
        (Number(l.quantity) !== 1 || Number(l.multiplier) !== 1)
      )
        ctx.addIssue({
          code: "custom",
          path: ["lines", i],
          message: "Un importe fijo se carga una sola vez",
        });
    const categoryNames = new Map<string, string>();
    for (const l of d.lines) {
      if (
        categoryNames.has(l.categoryId) &&
        categoryNames.get(l.categoryId) !== l.categoryName
      )
        ctx.addIssue({
          code: "custom",
          path: ["lines"],
          message: "Usá un mismo nombre por categoría",
        });
      categoryNames.set(l.categoryId, l.categoryName);
    }
  });
export type CostingDocument = z.infer<typeof costingDocumentSchema>;
export type CostingLine = z.infer<typeof costingLineSchema>;
export type CostingCatalogItem = z.infer<typeof costingItemFields> & {
  id: string;
  categoryId: string;
  active: boolean;
  version: number;
};
export type CostingCategory = {
  id: string;
  name: string;
  active: boolean;
  version: number;
};
export type CostingCatalog = {
  categories: CostingCategory[];
  items: CostingCatalogItem[];
};
export const costingSaveSchema = z
  .object({
    requestId: z.string().uuid(),
    expectedVersion: z.number().int().min(0),
    document: costingDocumentSchema,
  })
  .strict();
export const costingDuplicateSchema = z
  .object({
    requestId: z.string().uuid(),
    sourceVersion: z.number().int().positive(),
    title: z.string().trim().min(1).max(180),
    isTemplate: z.boolean().default(false),
  })
  .strict();
export const costingCategorySave = z
  .object({
    requestId: z.string().uuid(),
    expectedVersion: z.number().int().min(0),
    name: z.string().trim().min(1).max(100),
    active: z.boolean(),
  })
  .strict();
export const costingCatalogSave = costingItemFields
  .extend({
    requestId: z.string().uuid(),
    expectedVersion: z.number().int().min(0),
    categoryId: id,
    active: z.boolean(),
  })
  .strict();
const scaled = (v: string, decimals: number) => {
  const [a, b = ""] = v.split(".");
  return BigInt(a) * 10n ** BigInt(decimals) + BigInt(b.padEnd(decimals, "0"));
};
const round = (n: bigint, d: bigint) => (n + d / 2n) / d;
const MAX = 999_999_999_999n;
const bounded = (n: bigint) => {
  if (n > MAX)
    throw new Error("El importe del costeo supera el máximo admitido");
  return Number(n);
};
export function calculateCosting(input: CostingDocument) {
  const d = costingDocumentSchema.parse(input);
  let sum = 0n,
    entered = 0n;
  const categories = new Map<
    string,
    { id: string; name: string; costCents: number; pending: number }
  >();
  const lines = d.lines.map((l) => {
    const q = l.mode === "fixed" ? 10000n : scaled(l.quantity, 4),
      m = l.mode === "fixed" ? 10000n : scaled(l.multiplier, 4);
    const count = l.mode === "per_person" ? BigInt(d.people) : 1n;
    const raw =
      l.unitCost === null
        ? 0n
        : round(scaled(l.unitCost, 2) * q * m * count, 100_000_000n);
    const cost =
      l.taxTreatment === "recoverable"
        ? round(raw * 10000n, 10000n + scaled(l.costVatPercent, 2))
        : raw;
    sum += cost;
    entered += raw;
    bounded(sum);
    bounded(entered);
    const group = categories.get(l.categoryId) ?? {
      id: l.categoryId,
      name: l.categoryName,
      costCents: 0,
      pending: 0,
    };
    group.costCents += bounded(cost);
    group.pending += Number(l.unitCost === null);
    categories.set(l.categoryId, group);
    return {
      key: l.key,
      enteredCents: bounded(raw),
      costCents: bounded(cost),
      pending: l.unitCost === null,
    };
  });
  const count = BigInt(
    d.saleUnit === "person"
      ? d.people
      : d.saleUnit === "event"
        ? 1
        : d.saleQuantity,
  );
  const target = scaled(d.target, 2),
    vat = scaled(d.saleVatPercent, 2);
  // Keep fractions until the final selling unit is rounded. Markup and margin
  // are deliberately different bases; sales VAT is applied exactly once.
  let n = sum,
    den = count;
  if (d.pricingMode === "profit") n += target * count;
  else if (d.pricingMode === "markup") {
    n *= 10000n + target;
    den *= 10000n;
  } else {
    n *= 10000n;
    den *= 10000n - target;
  }
  const suggested = round(n * (10000n + vat), den * 10000n);
  const price =
    d.manualFinalPrice === null ? suggested : scaled(d.manualFinalPrice, 2);
  const gross = price * count,
    net = round(gross * 10000n, 10000n + vat),
    profit = net - sum;
  const pending = lines.filter((l) => l.pending).length,
    complete = d.lines.length > 0 && !pending;
  return {
    complete,
    pending,
    costCents: bounded(sum),
    enteredCostCents: bounded(entered),
    costPerPersonCents: bounded(round(sum, BigInt(d.people))),
    costPerSaleUnitCents: bounded(round(sum, count)),
    saleUnits: Number(count),
    suggestedPriceCents: bounded(suggested),
    finalPriceCents: bounded(price),
    grossSaleCents: bounded(gross),
    netSaleCents: bounded(net),
    saleVatCents: bounded(gross - net),
    profitCents: Number(profit),
    profitPerUnitCents: Math.round(Number(profit) / Number(count)),
    marginPercent: net === 0n ? null : Number((profit * 10000n) / net) / 100,
    minimumPriceCents: bounded(round(sum * (10000n + vat), count * 10000n)),
    lines,
    categories: [...categories.values()].map((g) => ({
      ...g,
      perPersonCents: Math.round(g.costCents / d.people),
    })),
  };
}
export type CostingTotals = ReturnType<typeof calculateCosting>;
export const emptyCosting = (): CostingDocument => ({
  title: "",
  kind: "event",
  isTemplate: false,
  status: "draft",
  people: 100,
  saleUnit: "person",
  saleQuantity: 1,
  pricingMode: "profit",
  target: "0",
  saleVatPercent: "21",
  manualFinalPrice: null,
  notes: "",
  lines: [],
});
export const COSTING_STARTERS = [
  [
    "food",
    "Cocina / Menú",
    [
      ["welcome", "Recepción", "per_person"],
      ["starter", "Entrada", "per_person"],
      ["main", "Plato principal", "per_person"],
      ["dessert", "Postre", "per_person"],
    ],
  ],
  [
    "drinks",
    "Bebidas",
    [
      ["soft", "Bebida sin alcohol", "per_person"],
      ["wine", "Vino", "per_person"],
      ["toast", "Brindis", "per_person"],
      ["ice", "Hielo por lote", "quantity"],
    ],
  ],
  [
    "venue",
    "Salón / Espacios",
    [
      ["hall", "Salón", "fixed"],
      ["equipment", "Equipamiento", "fixed"],
    ],
  ],
  [
    "staff",
    "Personal",
    [
      ["service", "Personal de salón", "quantity"],
      ["kitchen", "Cocina y bacha", "quantity"],
      ["setup", "Armado y limpieza", "quantity"],
    ],
  ],
  [
    "extras",
    "Extras y Producción",
    [
      ["decor", "Decoración", "fixed"],
      ["show", "Show / DJ", "fixed"],
    ],
  ],
  ["lodging", "Alojamiento", [["room", "Habitaciones × noches", "quantity"]]],
  ["spa", "SPA", [["spa", "Experiencia SPA", "per_person"]]],
  ["other", "Otros", []],
] as const;
export const COSTING_BUILTINS = [
  {
    name: "Evento con cena",
    kind: "event" as const,
    categories: ["food", "drinks", "venue", "staff", "extras"],
  },
  {
    name: "Cena especial",
    kind: "dinner" as const,
    categories: ["food", "drinks", "staff"],
  },
  {
    name: "Paquete con alojamiento y SPA",
    kind: "package" as const,
    categories: ["lodging", "food", "spa"],
  },
];
