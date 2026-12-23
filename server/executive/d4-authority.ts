/** Pre-contract safeguards only. This module neither calls Railway nor proves
 * that a checkout, resource limit, or cancellation has been verified remotely. */
export const d4Base = 'a7a635aa01f52470645fa959d5848c2976f425eb';
export const operationalWorkspace = '7d8c5527-174e-49ab-8b80-6d007929d57f';
export const d4ServiceNames = ['pms-synthetic', 'pms-postgres-synthetic',
  'executive-worker', 'executive-postgres-historical'] as const;
export const d4Profiles = [66, 150, 300] as const;
export const d4Operations = ['planning', 'lookup', 'availability', 'create',
  'modify', 'checkIn', 'checkOut', 'cashRead', 'cashWrite'] as const;
export const d4Scenarios = ['idle', 'extract', 'preserve', 'calculate', 'cycle', 'afterClose'] as const;
export const marginPercent = 5;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const cents = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0;

export type Checkout = {
  plan: 'hobby' | 'pro'; currency: 'USD'; feeCents: number; includedUsageCents: number;
  taxCents: number | null; otherCents: number | null; finalCents: number | null;
  authenticated: boolean; observedAt: string; evidenceSha256: string;
};
export function checkCheckout(q: Checkout, now: number, hobbyUnavailable: boolean) {
  if (q.authenticated !== true || !['hobby', 'pro'].includes(q.plan) || q.currency !== 'USD' || !/^[a-f0-9]{64}$/.test(q.evidenceSha256) ||
      !Number.isFinite(now) || !Number.isFinite(Date.parse(q.observedAt)) ||
      now < Date.parse(q.observedAt) || now - Date.parse(q.observedAt) > 15 * 60_000)
    throw Error('checkout_not_verified');
  if (![q.feeCents, q.includedUsageCents, q.taxCents, q.otherCents, q.finalCents].every(cents))
    throw Error('final_amount_unknown');
  if (q.finalCents !== q.feeCents + q.taxCents! + q.otherCents!) throw Error('checkout_total_inconsistent');
  const limit = q.plan === 'hobby' ? 1500 : 2000;
  if (q.finalCents! > limit) throw Error('authorized_budget_exceeded');
  if (q.plan === 'pro' && !hobbyUnavailable) throw Error('hobby_must_be_evaluated_first');
  return { plan: q.plan, chargedCents: q.finalCents!, includedUsageCents: q.includedUsageCents };
}

/** Included usage reduces overage; it is never an additional subscription fee.
 * Taxes/other charges here must be the totals supplied for the modeled bill,
 * not assumptions derived from the tax on an earlier or different invoice. */
export function modeledBill(q: Pick<Checkout, 'feeCents' | 'includedUsageCents'>,
  usageCents: number, taxCents: number | null, otherCents: number | null) {
  if (![q.feeCents, q.includedUsageCents, usageCents, taxCents, otherCents].every(cents))
    throw Error('bill_incomplete');
  return q.feeCents + Math.max(0, usageCents - q.includedUsageCents) + taxCents! + otherCents!;
}

export function deadlines(firstBillableAt: string) {
  const start = Date.parse(firstBillableAt);
  if (!Number.isFinite(start)) throw Error('billable_start_unknown');
  return { start, loadEnds: start + 240 * 60_000, exportEnds: start + 270 * 60_000,
    removalTarget: start + 330 * 60_000, absoluteEnd: start + 360 * 60_000 };
}
export function mayStart(phase: 'load' | 'export' | 'cleanup', at: number, firstBillableAt: string) {
  const d = deadlines(firstBillableAt);
  if (!Number.isFinite(at) || at < d.start) return false;
  return at < (phase === 'load' ? d.loadEnds : phase === 'export' ? d.exportEnds : d.absoluteEnd);
}

export type CreatedInventory = {
  workspace: { id: string; name: string; createdForD4: boolean };
  project: { id: string; workspaceId: string; name: string; createdForD4: boolean };
  services: { id: string; name: string; projectId: string; replicas: number;
    region: string; vCPUs: number; memoryGB: number; createdForD4: boolean }[];
  volumes: unknown[]; buckets: unknown[]; backups: unknown[]; publicDomains: unknown[];
};
/** A receipt alone is not platform evidence: the caller must read back the
 * actual inventory and compare it before every mutation or deletion. */
export function checkInventory(i: CreatedInventory, preexisting: readonly string[]) {
  const blocked = new Set([operationalWorkspace, ...preexisting]);
  const ids = [i.workspace.id, i.project.id, ...i.services.map(s => s.id)];
  if (ids.some(id => !uuid.test(id) || blocked.has(id)) || new Set(ids).size !== ids.length)
    throw Error('destination_not_new');
  if (i.workspace.createdForD4 !== true || i.project.createdForD4 !== true ||
      i.workspace.name !== 'Xenia Executive Lab 2D4' || i.project.name !== 'executive-2d4-synthetic' ||
      i.project.workspaceId !== i.workspace.id) throw Error('destination_identity');
  if (i.services.length !== 4 || new Set(i.services.map(s => s.name)).size !== 4 ||
      i.services.some(s => !d4ServiceNames.includes(s.name as typeof d4ServiceNames[number]) ||
        s.projectId !== i.project.id || s.createdForD4 !== true || s.replicas !== 1 ||
        !Number.isFinite(s.vCPUs) || s.vCPUs <= 0 || s.vCPUs > 2 ||
        !Number.isFinite(s.memoryGB) || s.memoryGB <= 0 || s.memoryGB > 2 || !s.region) ||
      new Set(i.services.map(s => s.region)).size !== 1) throw Error('service_bounds');
  if (i.volumes.length || i.buckets.length || i.backups.length || i.publicDomains.length)
    throw Error('unexpected_lab_resource');
  return true;
}

export type Finding = { op: typeof d4Operations[number]; scenario: typeof d4Scenarios[number];
  low: number; high: number; samples: number; errors: number; timeouts: number };
export function profileDecision(p: { executed: boolean; calibrated: boolean; findings: Finding[];
  extractionCausallyAdverse: boolean; specificCorrection: boolean }) {
  if (!p.executed) return 'NO ENSAYADO' as const;
  if (!p.calibrated) return 'D' as const;
  const keys = new Set(p.findings.map(f => f.op + ':' + f.scenario));
  if (p.findings.length !== d4Operations.length * d4Scenarios.length || keys.size !== p.findings.length ||
      d4Operations.some(op => d4Scenarios.some(s => !keys.has(op + ':' + s))) ||
      p.findings.some(f => !Number.isFinite(f.low) || !Number.isFinite(f.high) || f.low > f.high ||
        !Number.isSafeInteger(f.samples) || f.samples < 1 || f.errors || f.timeouts)) return 'D' as const;
  if (p.extractionCausallyAdverse && p.findings.some(f => f.scenario === 'extract' && f.low >= marginPercent))
    return p.specificCorrection ? 'B' as const : 'C' as const;
  return p.findings.every(f => f.high < marginPercent) ? 'A' as const : 'D' as const;
}
