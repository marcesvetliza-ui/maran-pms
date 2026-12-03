export const GROUP_RETENTION_LABELS = {
  ganancias: "Ganancias",
  iibb: "IIBB",
  suss: "SUSS",
  thispys: "THISPYS",
  iva: "IVA",
  otros: "Otros",
} as const;
export type GroupRetentionType = keyof typeof GROUP_RETENTION_LABELS;
export type GroupRetention = { tipo: string; monto: number };
export type GroupRetentionSummary = GroupRetention & {
  detalle?: GroupRetention[];
};
export type GroupRetentionInput = { tipo: GroupRetentionType; monto: string };
const invalid = (message: string) =>
  Object.assign(new Error(message), { statusCode: 400 });
const cents = (value: number) => Math.round(value * 100);
export const groupRetentionLabel = (tipo: string) =>
  Object.hasOwn(GROUP_RETENTION_LABELS, tipo)
    ? GROUP_RETENTION_LABELS[tipo as GroupRetentionType]
    : tipo === "varias" ? "Varias" : String(tipo);

/** Historical single retentions and new detailed summaries share their total. */
export function groupRetentionItems(
  retention: GroupRetentionSummary | null | undefined,
): GroupRetention[] {
  if (
    !retention ||
    !Number.isFinite(Number(retention.monto)) ||
    Number(retention.monto) <= 0
  )
    return [];
  if (
    Array.isArray(retention.detalle) &&
    retention.detalle.length &&
    retention.detalle.every(
      (r) =>
        r &&
        typeof r.tipo === "string" &&
        Number.isFinite(Number(r.monto)) &&
        Number(r.monto) > 0,
    ) &&
    retention.detalle.reduce((s, r) => s + cents(Number(r.monto)), 0) ===
      cents(Number(retention.monto))
  ) {
    return retention.detalle.map((r) => ({
      tipo: r.tipo,
      monto: Number(r.monto),
    }));
  }
  return [{ tipo: String(retention.tipo), monto: Number(retention.monto) }];
}

export function groupRetentionSummary(
  items: GroupRetention[],
): GroupRetentionSummary | undefined {
  if (!items.length) return undefined;
  const monto = items.reduce((s, r) => s + cents(r.monto), 0) / 100;
  return items.length === 1
    ? { tipo: items[0].tipo, monto }
    : { tipo: "varias", monto, detalle: items };
}

/** Retentions on room allocations plus the parent's non-room portion. */
export function groupRetentionTotals(
  payments: Array<{ notes?: unknown }>,
  extra: unknown = [],
) {
  const totals = Object.fromEntries(
    Object.keys(GROUP_RETENTION_LABELS).map((tipo) => [tipo, 0]),
  ) as Record<GroupRetentionType, number>;
  const add = (retention: GroupRetentionSummary | null | undefined) => {
    for (const item of groupRetentionItems(retention)) {
      if (Object.hasOwn(totals, item.tipo))
        totals[item.tipo as GroupRetentionType] += cents(item.monto);
    }
  };
  for (const payment of payments) {
    try {
      const parsed =
        typeof payment.notes === "string"
          ? JSON.parse(payment.notes)
          : payment.notes;
      add((parsed as any)?.retencion);
    } catch {
      /* Historical free-text notes are not a retention. */
    }
  }
  if (Array.isArray(extra)) extra.forEach(add);
  for (const tipo of Object.keys(totals) as GroupRetentionType[])
    totals[tipo] /= 100;
  return Object.values(totals).some((amount) => amount > 0)
    ? totals
    : undefined;
}

/** Idempotent normalization also accepts the legacy single-retention payload. */
export function normalizeGroupPaymentRows<
  T extends {
    method: string;
    amount: string | number;
    retention?: any;
    retentions?: any;
  },
>(rows: T[]): Array<T & { retention?: GroupRetentionSummary }> {
  if (!Array.isArray(rows) || !rows.length || rows.length > 20)
    throw invalid("Ingresá entre 1 y 20 medios de pago.");
  return rows.map((row) => {
    if (
      !row ||
      typeof row !== "object" ||
      Array.isArray(row) ||
      typeof row.method !== "string"
    )
      throw invalid("Medio de pago inválido.");
    const amount = Number(row.amount);
    if (
      !["number", "string"].includes(typeof row.amount) ||
      !Number.isFinite(amount) ||
      amount < 0 ||
      !Number.isSafeInteger(cents(amount))
    )
      throw invalid(
        "Cada importe de cobro debe ser un número mayor o igual a cero.",
      );
    if (row.retentions != null && row.retention != null)
      throw invalid("Informá las retenciones una sola vez.");
    let raw: unknown =
      row.retentions ??
      row.retention?.detalle ??
      (row.retention == null ? [] : [row.retention]);
    if (!Array.isArray(raw) || raw.length > 30)
      throw invalid(
        "Revisá la lista de retenciones (máximo 30 por medio de pago).",
      );
    const items: GroupRetention[] = raw.map((r) => {
      if (!r || typeof r.tipo !== "string" || !Object.hasOwn(GROUP_RETENTION_LABELS, r.tipo))
        throw invalid("Tipo de retención inválido.");
      const monto = Number(r.monto);
      if (
        !["number", "string"].includes(typeof r.monto) ||
        !Number.isFinite(monto) ||
        monto <= 0 ||
        !Number.isSafeInteger(cents(monto)) ||
        Number(monto.toFixed(2)) !== monto
      )
        throw invalid(
          "El monto de cada retención debe ser positivo y tener como máximo dos decimales.",
        );
      return { tipo: r.tipo, monto: cents(monto) / 100 };
    });
    if (
      items.length &&
      ["cuenta_corriente", "current_account"].includes(row.method)
    )
      throw invalid("Las retenciones no aplican a pagos por Cuenta Corriente.");
    const retention = groupRetentionSummary(items);
    if (
      row.retention?.detalle &&
      (!retention ||
        row.retention.tipo !== retention.tipo ||
        cents(Number(row.retention.monto)) !== cents(retention.monto))
    )
      throw invalid("El detalle de las retenciones no coincide con su total.");
    if (!Number.isSafeInteger(cents(amount) + cents(retention?.monto || 0)))
      throw invalid("El total del medio de pago es demasiado grande.");
    const { retentions: _plural, ...rest } = row;
    return { ...rest, retention } as T & { retention?: GroupRetentionSummary };
  });
}

/** Exact cents, respecting every destination's remaining capacity. */
export function splitRetentionCents(
  total: number,
  capacities: number[],
): number[] {
  let remaining = total,
    capacity = capacities.reduce((s, n) => s + n, 0);
  if (
    total < 0 ||
    total > capacity ||
    !Number.isSafeInteger(total) ||
    capacities.some((n) => n < 0 || !Number.isSafeInteger(n))
  )
    throw invalid(
      "No se puede distribuir la retención sin alterar sus importes.",
    );
  return capacities.map((value) => {
    const share = capacity
      ? Math.min(
          value,
          Number(
            (BigInt(remaining) * BigInt(value) + BigInt(capacity) / 2n) /
              BigInt(capacity),
          ),
        )
      : 0;
    remaining -= share;
    capacity -= value;
    return share;
  });
}

export function splitGroupRetentions(
  retention: GroupRetentionSummary | undefined,
  grossShares: number[],
): GroupRetention[][] {
  const result = grossShares.map(() => [] as GroupRetention[]);
  let capacities = splitRetentionCents(
    cents(retention?.monto || 0),
    grossShares,
  );
  for (const item of groupRetentionItems(retention)) {
    const shares = splitRetentionCents(cents(item.monto), capacities);
    shares.forEach((share, i) => {
      if (share > 0) result[i].push({ tipo: item.tipo, monto: share / 100 });
    });
    capacities = capacities.map((n, i) => n - shares[i]);
  }
  return result;
}
