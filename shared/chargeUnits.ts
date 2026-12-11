/** The charge editor persists integer quantities as a terminal `(xN)` suffix. */
export type ChargeBillingTransfer = {
  unit: number;
  amountCents: number;
  requestId: string;
  targetChargeId: string;
};
export function chargeUnits<
  T extends {
    id: string;
    description: string;
    amount: string | number;
    category?: string;
    hospitalityUnits?: number | null;
    billingTransfers?: ChargeBillingTransfer[];
  },
>(charge: T): T[] {
  const match = String(charge.description || "").match(/\s+\(x([1-9]\d*)\)$/);
  const quantity = charge.hospitalityUnits ?? (match ? Number(match[1]) : 1);
  const cents = Math.round(Number(charge.amount) * 100);
  const excluded = [
    "transfer_in",
    "transfer_out",
    "adjustment",
    "payment",
  ].includes(charge.category || "");
  if (
    !excluded &&
    quantity >= 1 &&
    quantity <= 1000 &&
    Number.isSafeInteger(cents) &&
    charge.billingTransfers?.length
  ) {
    const transferred = new Set(charge.billingTransfers.map((t) => t.unit));
    const available = Array.from(
      { length: Math.max(1, quantity) },
      (_, i) => i + 1,
    ).filter((i) => !transferred.has(i));
    const remaining =
      cents -
      charge.billingTransfers.reduce((sum, t) => sum + t.amountCents, 0);
    if (!available.length || remaining <= 0) return [];
    return available.map((unit, index) => ({
      ...charge,
      id: quantity > 1 ? `charge-unit:${charge.id}:${unit}` : charge.id,
      amount:
        (Math.floor(remaining / available.length) +
          (index < remaining % available.length ? 1 : 0)) /
        100,
      description:
        quantity > 1
          ? `${(match ? charge.description.slice(0, match.index) : charge.description).trim()} · unidad ${unit} de ${quantity}`
          : charge.description,
    }));
  }
  if (
    quantity < 2 ||
    quantity > 1000 ||
    !Number.isSafeInteger(cents) ||
    cents < quantity ||
    excluded
  )
    return [charge];
  return Array.from({ length: quantity }, (_, index) => ({
    ...charge,
    id: `charge-unit:${charge.id}:${index + 1}`,
    amount:
      (Math.floor(cents / quantity) + (index < cents % quantity ? 1 : 0)) / 100,
    description: `${(match ? charge.description.slice(0, match.index) : charge.description).trim()} · unidad ${index + 1} de ${quantity}`,
  }));
}

export function unitParent(id: string): string | null {
  return /^charge-unit:(.+):[1-9]\d*$/.exec(id)?.[1] ?? null;
}

/** Allocate old grouped documents to remaining unit capacity, retaining any excess. */
export function expandChargeUnitCoverage(
  amounts: Record<string, number>,
  units: { id: string; amount: number | string }[],
): Record<string, number> {
  const result = { ...amounts };
  const groups = new Map<string, typeof units>();
  for (const unit of units) {
    const parent = unitParent(unit.id);
    if (parent) groups.set(parent, [...(groups.get(parent) || []), unit]);
  }
  for (const [parent, rows] of groups) {
    let legacy = Math.max(0, Math.round((result[parent] || 0) * 100));
    delete result[parent];
    for (const row of rows) {
      const direct = Math.max(0, Math.round((result[row.id] || 0) * 100));
      const take = Math.min(
        legacy,
        Math.max(0, Math.round(Number(row.amount) * 100) - direct),
      );
      legacy -= take;
      result[row.id] = (direct + take) / 100;
    }
    if (legacy) result[rows[0].id] = (result[rows[0].id] || 0) + legacy / 100;
  }
  return result;
}

export function groupedChargeCoverage(
  amounts: Record<string, number>,
  parent: string,
): number {
  return Object.entries(amounts).reduce(
    (total, [id, amount]) =>
      total + (id === parent || unitParent(id) === parent ? amount : 0),
    0,
  );
}

/** Financial selection omits moved units; the folio can still display their provenance. */
export function chargeUnitsForDisplay<
  T extends {
    id: string;
    description: string;
    amount: string | number;
    category?: string;
    hospitalityUnits?: number | null;
    billingTransfers?: ChargeBillingTransfer[];
  },
>(charge: T): (T & { billingTransferred?: boolean })[] {
  if (!charge.billingTransfers?.length) return chargeUnits(charge);
  const available = new Map(chargeUnits(charge).map((unit) => [unit.id, unit]));
  return chargeUnits({ ...charge, billingTransfers: [] })
    .map((unit) => {
      const index = unitParent(unit.id)
        ? Number(unit.id.slice(unit.id.lastIndexOf(":") + 1))
        : 1;
      const transfer = charge.billingTransfers!.find((t) => t.unit === index);
      return transfer
        ? {
            ...unit,
            amount: transfer.amountCents / 100,
            description: unit.description + " · transferida",
            billingTransferred: true,
          }
        : available.get(unit.id)!;
    })
    .filter(Boolean);
}
