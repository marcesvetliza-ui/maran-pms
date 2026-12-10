import { z } from "zod";
export const MONTHLY_CLOSE_PERMISSION = "api:reports:monthly-close";
export const closePeriod = z
  .string()
  .regex(/^(20\d{2})-(0[1-9]|1[0-2])$/, "Elegí un mes válido");
export function closeRange(period: string) {
  closePeriod.parse(period);
  const [year, month] = period.split("-").map(Number),
    last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    from: period + "-01",
    to: period + "-" + String(last).padStart(2, "0"),
    reportPeriod: `${String(month).padStart(2, "0")}/${year}`,
  };
}
export function canonicalClose(value: unknown): string {
  function normalize(v: any): any {
    return v instanceof Date
      ? v.toISOString()
      : Array.isArray(v)
        ? v.map(normalize)
        : v && typeof v === "object"
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, normalize(v[k])]),
            )
          : v;
  }
  return JSON.stringify(normalize(value));
}
export type CloseMetric = {
  key: string;
  label: string;
  value: string;
  unit: "money" | "count" | "percent";
};
export type CloseEvidence = {
  id: string;
  label: string;
  date: string;
  amount: string;
  status: string;
  fingerprint: string;
  details?: Record<string, unknown>;
};
export type CloseRanking = {
  id: string;
  label: string;
  quantityLabel: string;
  amountLabel: string | null;
  criterion: string;
  rows: Array<{ id: string; label: string; quantity: string; amount: string | null }>;
};
export function rankedCloseRows(ranking: CloseRanking, by: "quantity" | "amount", limit = 5) {
  return ranking.rows.filter(r => by !== "amount" || r.amount !== null).slice().sort((a,b) =>
    Number(b[by]) - Number(a[by]) || a.label.localeCompare(b.label, "es") || a.id.localeCompare(b.id)
  ).slice(0, limit);
}
export type CloseSection = {
  id: string;
  label: string;
  criterion: string;
  metrics: CloseMetric[];
  evidence: CloseEvidence[];
  warnings: string[];
  rankings?: CloseRanking[];
};
export type ClosePayload = {
  schemaVersion: 1 | 2;
  period: string;
  from: string;
  to: string;
  currency: "ARS";
  provisional: boolean;
  sections: CloseSection[];
  managementReport: unknown;
  comparison?: { period: string; version: number; metrics: Array<{ label: string; value: string; previous: string; unit: CloseMetric["unit"] }> };
};
export function monthlyCloseOverview(payload: ClosePayload): CloseMetric[] {
 const selected = [
  ["sales","total","Facturación fiscal neta"],
  ["collections","total","Cobros registrados"],
  ["purchases","net","Neto documental de compras"],
  ["receivables","debt","Deuda de C.C. al corte"],
  ["area-lodging","occupancy","Ocupación"],
  ["area-lodging","nights","Noches ocupadas"],
 ];
 return selected.flatMap(([section,key,label]) => {
  const m=payload.sections.find(s=>s.id===section)?.metrics.find(m=>m.key===key);
  return m ? [{...m,key:section+":"+key,label}] : [];
 });
}
export type FinancialCloseVersion = {
  id: string;
  period: string;
  version: number;
  fingerprint: string;
  note: string;
  reason: string;
  createdBy: string;
  createdAt: string;
  requestId: string;
  payload: ClosePayload;
};
export type CloseDifference = {
  section: string;
  label: string;
  metrics: Array<{
    label: string;
    before: string | null;
    after: string | null;
    unit: CloseMetric["unit"];
  }>;
  records: Array<{
    id: string;
    label: string;
    change: "added" | "removed" | "changed";
    before: string | null;
    after: string | null;
  }>;
  criterionChanged: boolean;
  warningsChanged: boolean;
  rankingsChanged?: boolean;
};
export function compareFinancialClose(
  before: ClosePayload,
  after: ClosePayload,
): CloseDifference[] {
  const ids = new Set([...before.sections, ...after.sections].map((s) => s.id)),
    result: CloseDifference[] = [];
  for (const id of ids) {
    const a = before.sections.find((s) => s.id === id),
      b = after.sections.find((s) => s.id === id),
      metrics: CloseDifference["metrics"] = [],
      records: CloseDifference["records"] = [];
    for (const key of new Set(
      [...(a?.metrics ?? []), ...(b?.metrics ?? [])].map((m) => m.key),
    )) {
      const old = a?.metrics.find((m) => m.key === key),
        next = b?.metrics.find((m) => m.key === key);
      if (old?.value !== next?.value)
        metrics.push({
          label: next?.label ?? old!.label,
          before: old?.value ?? null,
          after: next?.value ?? null,
          unit: next?.unit ?? old!.unit,
        });
    }
    const left = new Map(a?.evidence.map((r) => [r.id, r]) ?? []),
      right = new Map(b?.evidence.map((r) => [r.id, r]) ?? []);
    for (const key of new Set([...left.keys(), ...right.keys()])) {
      const old = left.get(key),
        next = right.get(key);
      if (old?.fingerprint !== next?.fingerprint)
        records.push({
          id: key,
          label: next?.label ?? old!.label,
          change: !old ? "added" : !next ? "removed" : "changed",
          before: old?.amount ?? null,
          after: next?.amount ?? null,
        });
    }
    const criterionChanged = a?.criterion !== b?.criterion,
      warningsChanged =
        canonicalClose(a?.warnings ?? []) !== canonicalClose(b?.warnings ?? []);
    const rankingsChanged = canonicalClose(a?.rankings ?? []) !== canonicalClose(b?.rankings ?? []);
    if (metrics.length || records.length || criterionChanged || warningsChanged || rankingsChanged)
      result.push({
        section: id,
        label: b?.label ?? a!.label,
        metrics,
        records,
        criterionChanged,
        warningsChanged,
        ...(rankingsChanged ? { rankingsChanged: true } : {}),
      });
  }
  if(canonicalClose(before.comparison ?? null)!==canonicalClose(after.comparison ?? null))
    result.push({section:"comparison",label:"Comparación con el mes anterior",metrics:[],records:[],criterionChanged:true,warningsChanged:false});
  return result;
}
export const approveCloseInput = z
  .object({
    requestId: z.string().uuid(),
    period: closePeriod,
    fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
    expectedVersion: z.number().int().min(0),
    reviewed: z.literal(true),
    note: z.string().trim().max(4000),
    reason: z.string().trim().max(1500),
  })
  .strict();
