import { z } from "zod";

export const RECONCILIATION_PERMISSION = "api:bank-reconciliation:manage";
export const RECONCILIATION_MENU = "sidebar:/admin/reconciliation";
export const moneyText = z
  .string()
  .regex(
    /^-?\d{1,12}(\.\d{1,2})?$/,
    "Usá un importe con punto decimal y hasta dos decimales",
  );
export function cents(value: string): number {
  if (!moneyText.safeParse(value).success) throw Error("Importe inválido");
  const negative = value.startsWith("-");
  const [integer, fraction = ""] = value.replace(/^-/, "").split(".");
  return (
    (negative ? -1 : 1) *
    (Number(integer) * 100 + Number(fraction.padEnd(2, "0")))
  );
}
export function money(value: number): string {
  if (!Number.isSafeInteger(value)) throw Error("Importe fuera de rango");
  return `${value < 0 ? "-" : ""}${Math.floor(Math.abs(value) / 100)}.${String(Math.abs(value) % 100).padStart(2, "0")}`;
}
export const bankDate = z.string().refine((value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + "T12:00:00Z");
  return (
    Number.isFinite(d.getTime()) &&
    d.toISOString().slice(0, 10) === value &&
    value >= "2000-01-01" &&
    value <= "2100-12-31"
  );
}, "Fecha inválida");
const column = z.number().int().min(0).max(99);
export const importInput = z
  .object({
    requestId: z.string().uuid(),
    account: z.string().trim().min(2).max(100),
    currency: z.literal("ARS"),
    filename: z.string().trim().min(1).max(180),
    csv: z.string().min(1).max(500000),
    delimiter: z.enum([";", ",", "\t"]),
    decimal: z.enum([",", "."]),
    dateFormat: z.enum(["dmy", "ymd"]),
    columns: z.object({
      date: column,
      description: column,
      reference: column.nullable(),
      amount: column.nullable(),
      credit: column.nullable(),
      debit: column.nullable(),
    }),
  })
  .strict();
export type BankImportInput = z.infer<typeof importInput>;
export type StatementRow = {
  date: string;
  description: string;
  reference: string;
  amount: string;
  row: number;
};
export function parseBankCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [],
    row: string[] = [];
  let cell = "",
    quoted = false,
    closed = false;
  const raw = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (quoted) {
      if (c === '"' && raw[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
        closed = true;
      } else cell += c;
    } else if (c === '"' && !cell && !closed) quoted = true;
    else if (c === delimiter || c === "\n" || c === "\r") {
      row.push(cell.trim());
      cell = "";
      closed = false;
      if (c !== delimiter) {
        if (row.some(Boolean)) rows.push([...row]);
        row.length = 0;
        if (c === "\r" && raw[i + 1] === "\n") i++;
      }
    } else {
      if (closed && c.trim())
        throw Error("CSV inválido: hay texto después de una comilla de cierre");
      if (!closed) cell += c;
    }
    if (cell.length > 5000 || row.length > 100 || rows.length > 1001)
      throw Error("El CSV excede 1.000 movimientos o 100 columnas");
  }
  if (quoted) throw Error("CSV inválido: falta cerrar una comilla");
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push([...row]);
  return rows;
}
export function parseBankAmount(raw: string, decimal: "," | "."): string {
  let s = raw
    .trim()
    .replace(/^(?:ARS|\$)\s*/i, "")
    .replace(/\s/g, "");
  if (!s) return "0.00";
  if (/^\(.*\)$/.test(s)) s = "-" + s.slice(1, -1);
  const pattern =
    decimal === ","
      ? /^-?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/
      : /^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/;
  if (!pattern.test(s))
    throw Error("Importe ambiguo o inválido: revisá el separador decimal");
  s =
    decimal === ","
      ? s.replace(/\./g, "").replace(",", ".")
      : s.replace(/,/g, "");
  return money(cents(s));
}
export function normalizedStatement(input: BankImportInput): {
  headers: string[];
  rows: StatementRow[];
  errors: string[];
} {
  const table = parseBankCsv(input.csv, input.delimiter),
    headers = table.shift() ?? [],
    rows: StatementRow[] = [],
    errors: string[] = [];
  const c = input.columns;
  if (
    headers.length < 2 ||
    (!Number.isInteger(c.amount) && (c.credit === null || c.debit === null))
  )
    throw Error(
      "Elegí las columnas de fecha, descripción e importe (o crédito y débito)",
    );
  const indices = [
    c.date,
    c.description,
    c.reference,
    ...(c.amount !== null ? [c.amount] : [c.credit, c.debit]),
  ].filter((v): v is number => v !== null);
  if (
    new Set(indices).size !== indices.length ||
    indices.some((i) => i >= headers.length)
  )
    throw Error("Cada columna seleccionada debe existir y ser distinta");
  table.forEach((r, i) => {
    try {
      if (r.length !== headers.length)
        throw Error("Cantidad de columnas diferente al encabezado");
      let date = r[c.date];
      if (input.dateFormat === "dmy") {
        const parts = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(date);
        if (!parts)
          throw Error("La fecha debe ser día/mes/año con cuatro dígitos");
        date = `${parts[3]}-${parts[2].padStart(2, "0")}-${parts[1].padStart(2, "0")}`;
      }
      if (!bankDate.safeParse(date).success) throw Error("Fecha inválida");
      let value: number;
      if (c.amount !== null)
        value = cents(parseBankAmount(r[c.amount], input.decimal));
      else {
        const credit = cents(parseBankAmount(r[c.credit!], input.decimal)),
          debit = cents(parseBankAmount(r[c.debit!], input.decimal));
        if (credit < 0 || debit < 0 || (credit && debit))
          throw Error(
            "Crédito y débito deben ser positivos y no coexistir en la misma fila",
          );
        value = credit - debit;
      }
      if (!value) throw Error("El movimiento no tiene importe");
      if (
        !r[c.description] ||
        r[c.description].length > 500 ||
        (c.reference !== null && r[c.reference].length > 180)
      )
        throw Error("Descripción vacía o texto demasiado largo");
      rows.push({
        date,
        description: r[c.description],
        reference: c.reference === null ? "" : r[c.reference],
        amount: money(value),
        row: i + 2,
      });
    } catch (e) {
      errors.push(`Fila ${i + 2}: ${(e as Error).message}`);
    }
  });
  if (!table.length) errors.push("El CSV no tiene movimientos");
  if (table.length > 1000)
    errors.push("Importá hasta 1.000 movimientos por archivo");
  return { headers, rows, errors };
}
export const sourceSelection = z
  .object({
    kind: z.enum(["cash", "document"]),
    id: z.string().min(1).max(180),
    amount: moneyText.refine((v) => cents(v) > 0),
    fingerprint: z.string().length(64),
  })
  .strict();
export const reconciliationInput = z
  .object({
    requestId: z.string().uuid(),
    lineId: z.string().uuid(),
    amount: moneyText.refine((v) => cents(v) !== 0),
    note: z.string().trim().max(1500),
    sources: z.array(sourceSelection).min(1).max(100),
  })
  .strict();
export type ReconciliationInput = z.infer<typeof reconciliationInput>;
export type ReconciliationSource = {
  kind: "cash" | "document";
  id: string;
  date: string;
  label: string;
  reference: string;
  method: string;
  amount: string;
  used: string;
  remaining: string;
  fingerprint: string;
  deductions?: { expenses: string; taxCredits: string };
};
export type BankLine = StatementRow & {
  id: string;
  account: string;
  currency: "ARS";
  allocated: string;
  remaining: string;
  status: "pending" | "partial" | "reconciled" | "review" | "excluded";
  note: string;
  version: number;
  excludedReason: string | null;
};
export type ReconciliationGroup = {
  id: string;
  amount: string;
  note: string;
  createdBy: string;
  createdAt: string;
  voidReason: string | null;
  voidedAt: string | null;
  stale: boolean;
  sources: Array<{
    kind: "cash" | "document";
    id: string;
    amount: string;
    snapshot: ReconciliationSource;
    changed: boolean;
  }>;
};
