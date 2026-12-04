import type { Express, Request, Response } from "express";
import { createHash, randomUUID } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { z, ZodError } from "zod";
import {
  db,
  withDatabaseTransaction,
  withReadOnlyDatabaseTransaction,
} from "./db";
import { requireAuth, requirePermission } from "./auth";
import {
  RECONCILIATION_MENU,
  RECONCILIATION_PERMISSION,
  importInput,
  normalizedStatement,
  reconciliationInput,
  bankDate,
  cents,
  money,
  type BankImportInput,
  type BankLine,
  type ReconciliationGroup,
  type ReconciliationSource,
} from "@shared/bankReconciliation";
const rows = async <T = any>(q: SQL) => (await db.execute(q)).rows as T[];
const stable = (x: any): any =>
  x instanceof Date
    ? x.toISOString()
    : Array.isArray(x)
      ? x.map(stable)
      : x && typeof x === "object"
        ? Object.fromEntries(
            Object.keys(x)
              .sort()
              .map((k) => [k, stable(x[k])]),
          )
        : x;
const hash = (x: unknown) =>
  createHash("sha256")
    .update(JSON.stringify(stable(x)))
    .digest("hex");
function fail(message: string, status = 409): never {
  throw Object.assign(new Error(message), { status });
}
const lock = () =>
  db.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext('bank-reconciliation:v1'))`,
  );
const accountKey = (s: string) =>
  s.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("es-AR");
const actor = (r: Request) => r.user!.fullName || r.user!.username;
const timestamp = (x: any) => (x instanceof Date ? x.toISOString() : x);
async function audit(
  req: Request,
  action: "create" | "update",
  id: string,
  description: string,
  details: unknown,
) {
  await db.execute(
    sql`INSERT INTO audit_logs(user_id,user_name,action,module,entity_type,entity_id,description,details,ip_address,timestamp)VALUES(${req.user!.id},${actor(req)},${action},'bank_reconciliation','reconciliation',${id},${description},${JSON.stringify(details)},${req.ip ?? null},now())`,
  );
}
// The original financial records are always read-only. No import or link route
// writes cash, payments, supplier documents, accounting entries or balances.
// Caja's amounts are ARS (no per-movement currency); no FX is inferred.
function sourcesCte() {
  return sql`WITH sources AS (
    SELECT 'cash'::text AS kind,c.id::text,(c.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'America/Argentina/Buenos_Aires')::date AS date,
      concat_ws(' · ',c.source_label,c.area,c.receipt_number) AS label,concat_ws(' · ',NULLIF(c.receipt_number,''),NULLIF(p.reference,''),NULLIF(gp.reference,'')) AS reference,c.payment_method AS method,c.amount,
      jsonb_build_object('id',c.id,'amount',c.amount::text,'date',c.created_at,'method',c.payment_method,'movement',c.movement_type,'annulled',c.anulado,'sourceType',c.source_type,'sourceId',c.source_id,'paymentId',c.payment_id,
        'paymentStatus',p.status,'paymentAmount',p.amount,'groupId',gp.id,'groupAmount',gp.amount,'groupDetail',gp.payment_method_detail,'spaStatus',sp.status,'spaAmount',sp.amount) AS financial,
      NULL::numeric AS expenses,NULL::numeric AS tax_credits
    FROM cash_movements c
    LEFT JOIN payments p ON c.source_type='reservation' AND p.id=c.payment_id AND p.reservation_id=c.source_id
    LEFT JOIN group_payments gp ON c.source_type='group_payment' AND gp.id=COALESCE(c.payment_id,c.source_id)
    LEFT JOIN spa_payments sp ON c.source_type='spa_account' AND sp.id=c.payment_id AND sp.account_id=c.source_id
    WHERE NOT c.anulado AND c.movement_type='income' AND c.amount<>0
      AND c.payment_method IN('transferencia','tarjeta_debito','tarjeta_credito','mercadopago')
      AND (p.id IS NULL OR (p.status='active' AND p.group_payment_id IS NULL)) AND (sp.id IS NULL OR sp.status='active')
      AND (c.source_type<>'group_payment' OR gp.id IS NOT NULL)
      AND (c.payment_id IS NULL OR c.source_type NOT IN('reservation','spa_account') OR p.id IS NOT NULL OR sp.id IS NOT NULL)
      AND COALESCE(c.receipt_type,'')<>'inicio_caja'
      AND NOT EXISTS(SELECT 1 FROM cash_movements duplicate WHERE duplicate.id<>c.id AND NOT duplicate.anulado AND duplicate.movement_type='income' AND duplicate.payment_method=c.payment_method AND duplicate.source_type=c.source_type AND ((c.payment_id IS NOT NULL AND duplicate.payment_id=c.payment_id) OR (c.source_type='group_payment' AND COALESCE(duplicate.payment_id,duplicate.source_id)=COALESCE(c.payment_id,c.source_id))))
    UNION ALL
    SELECT 'document',p.id::text,p.fecha_emision,concat_ws(' · ',p.tipo_comprobante,p.numero_comprobante,COALESCE(s.razon_social,p.proveedor_nombre)),p.numero_comprobante,p.tipo_comprobante,-p.monto_total,
      jsonb_build_object('id',p.id,'type',p.tipo_comprobante,'amount',p.monto_total::text,'status',p.estado,'fields',jsonb_build_array(p.monto_neto,p.monto_iva21,p.monto_iva27,p.monto_iva105,p.monto_iva5,p.monto_iva25,p.monto_exento,p.monto_no_gravado,p.impuestos_internos,p.ley_25413,p.percepcion_iibb,p.percepcion_iva,p.percepcion_ganancias,p.retencion_iibb,p.retencion_iva,p.retencion_ganancias,p.retencion_suss,p.retencion_municipal)),
      p.monto_total-CASE WHEN p.tipo_comprobante='LIQ-TARJETA' THEN COALESCE(p.retencion_iibb,0)+COALESCE(p.retencion_iva,0)+COALESCE(p.retencion_ganancias,0)+COALESCE(p.retencion_suss,0)+COALESCE(p.retencion_municipal,0) ELSE 0 END,
      CASE WHEN p.tipo_comprobante='LIQ-TARJETA' THEN COALESCE(p.retencion_iibb,0)+COALESCE(p.retencion_iva,0)+COALESCE(p.retencion_ganancias,0)+COALESCE(p.retencion_suss,0)+COALESCE(p.retencion_municipal,0) ELSE 0 END
    FROM purchase_invoices p LEFT JOIN accounting_suppliers s ON s.id=p.supplier_id
    WHERE p.tipo_comprobante IN('LIQ-TARJETA','RESUMEN-BANCO') AND p.estado<>'anulado' AND p.monto_total>0
  ), used AS (
    SELECT s.kind,s.source_id,SUM(s.amount) AS used FROM bank_reconciliation_sources s JOIN bank_reconciliations r ON r.id=s.reconciliation_id WHERE r.voided_at IS NULL GROUP BY s.kind,s.source_id
  )`;
}
function source(r: any): ReconciliationSource {
  const total = Math.abs(cents(r.amount)),
    used = cents(r.used ?? "0");
  return {
    kind: r.kind,
    id: r.id,
    date: r.date,
    label: r.label,
    reference: r.reference,
    method: r.method,
    amount: r.amount,
    used: money(used),
    remaining: money(Math.max(0, total - used)),
    fingerprint: hash(r.financial),
    ...(r.kind === "document"
      ? { deductions: { expenses: r.expenses, taxCredits: r.tax_credits } }
      : {}),
  };
}
async function getSources(selection?: Array<{ kind: string; id: string }>) {
  if (selection?.length === 0) return [];
  return (
    await rows(sql`${sourcesCte()} SELECT s.*,COALESCE(u.used,0)::text AS used FROM sources s LEFT JOIN used u ON u.kind=s.kind AND u.source_id=s.id
    ${selection ? sql`WHERE EXISTS(SELECT 1 FROM jsonb_to_recordset(${JSON.stringify(selection)}::jsonb) AS i(kind text,id text) WHERE i.kind=s.kind AND i.id=s.id)` : sql``}`)
  ).map(source);
}
async function groups(lineId: string): Promise<ReconciliationGroup[]> {
  const records = await rows(
    sql`SELECT * FROM bank_reconciliations WHERE line_id=${lineId} ORDER BY created_at,id`,
  );
  const allocations = await rows(
    sql`SELECT s.* FROM bank_reconciliation_sources s JOIN bank_reconciliations r ON r.id=s.reconciliation_id WHERE r.line_id=${lineId}`,
  );
  return hydrateGroups(records, allocations);
}
async function hydrateGroups(
  records: any[],
  allocations: any[],
): Promise<ReconciliationGroup[]> {
  const current = new Map(
    (
      await getSources(
        allocations.map((s) => ({ kind: s.kind, id: s.source_id })),
      )
    ).map((s) => [s.kind + ":" + s.id, s]),
  );
  return records.map((r) => {
    const entries = allocations
      .filter((s) => s.reconciliation_id === r.id)
      .map((s) => ({
        kind: s.kind,
        id: s.source_id,
        amount: s.amount,
        snapshot: s.snapshot,
        changed:
          current.get(s.kind + ":" + s.source_id)?.fingerprint !==
          s.fingerprint,
      }));
    return {
      id: r.id,
      amount: r.amount,
      note: r.note,
      createdBy: r.created_by,
      createdAt: timestamp(r.created_at),
      voidReason: r.void_reason,
      voidedAt: timestamp(r.voided_at),
      stale: !r.voided_at && entries.some((s) => s.changed),
      sources: entries,
    };
  });
}
async function line(id: string): Promise<BankLine> {
  const [r] = await rows(
    sql`SELECT l.*,i.account_label FROM bank_statement_lines l JOIN bank_statement_imports i ON i.id=l.import_id WHERE l.id=${id}`,
  );
  if (!r) fail("Movimiento del extracto no encontrado", 404);
  return projectLine(r, await groups(id));
}
function projectLine(r: any, history: ReconciliationGroup[]): BankLine {
  const active = history.filter((g) => !g.voidedAt),
    allocated = active.reduce((n, g) => n + cents(g.amount), 0),
    remaining = cents(r.amount) - allocated;
  return {
    id: r.id,
    date: r.occurred_on,
    description: r.description,
    reference: r.reference,
    amount: r.amount,
    row: r.source_row,
    account: r.account_label,
    currency: r.currency,
    note: r.note,
    version: r.version,
    excludedReason: r.excluded_reason,
    allocated: money(allocated),
    remaining: money(remaining),
    status: r.excluded_reason
      ? "excluded"
      : active.some((g) => g.stale)
        ? "review"
        : remaining === 0
          ? "reconciled"
          : allocated
            ? "partial"
            : "pending",
  };
}
/** Batch read of the same inbox/status logic for a monthly review. */
export async function bankReconciliationPeriod(from: string, to: string) {
  const items = await rows(
    sql`SELECT l.*,i.account_label FROM bank_statement_lines l JOIN bank_statement_imports i ON i.id=l.import_id WHERE l.occurred_on BETWEEN ${from}::date AND ${to}::date ORDER BY l.occurred_on,l.id`,
  );
  const records = await rows(
    sql`SELECT r.* FROM bank_reconciliations r JOIN bank_statement_lines l ON l.id=r.line_id WHERE l.occurred_on BETWEEN ${from}::date AND ${to}::date ORDER BY r.created_at,r.id`,
  );
  const allocations = await rows(
    sql`SELECT s.* FROM bank_reconciliation_sources s JOIN bank_reconciliations r ON r.id=s.reconciliation_id JOIN bank_statement_lines l ON l.id=r.line_id WHERE l.occurred_on BETWEEN ${from}::date AND ${to}::date ORDER BY s.reconciliation_id,s.kind,s.source_id`,
  );
  const hydrated = await hydrateGroups(records, allocations);
  const byLine = new Map<string, ReconciliationGroup[]>();
  for (const record of records) {
    const list = byLine.get(record.line_id) ?? [];
    list.push(hydrated.find((g) => g.id === record.id)!);
    byLine.set(record.line_id, list);
  }
  return items.map((r) => {
    const history = byLine.get(r.id) ?? [];
    return { line: projectLine(r, history), groups: history };
  });
}
async function preview(input: BankImportInput) {
  let parsed: ReturnType<typeof normalizedStatement>;
  try {
    parsed = normalizedStatement(input);
  } catch (e) {
    fail((e as Error).message, 400);
  }
  const occurrences = new Map<string, number>();
  const candidates = parsed.rows.map((r) => {
    const base = hash([r.date, r.description, r.reference, r.amount]),
      n = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, n);
    return { ...r, fingerprint: hash([base, n]) };
  });
  const existing = new Set(
    (
      await rows(
        sql`SELECT fingerprint FROM bank_statement_lines WHERE account_key=${accountKey(input.account)} AND currency=${input.currency} AND fingerprint IN(SELECT jsonb_array_elements_text(${JSON.stringify(candidates.map((c) => c.fingerprint))}::jsonb))`,
      )
    ).map((r) => r.fingerprint),
  );
  const data = candidates.map((r) => ({
    ...r,
    duplicate: existing.has(r.fingerprint),
  }));
  return {
    ...parsed,
    rows: data,
    newCount: data.filter((r) => !r.duplicate).length,
    duplicateCount: data.filter((r) => r.duplicate).length,
  };
}
export function registerBankReconciliation(app: Express) {
  const root = "/api/bank-reconciliation";
  function route(
    method: "get" | "post" | "patch",
    path: string,
    handler: (req: Request, res: Response) => Promise<unknown>,
  ) {
    app[method](
      root + path,
      requireAuth,
      requirePermission(RECONCILIATION_MENU),
      requirePermission(RECONCILIATION_PERMISSION),
      async (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        try {
          await handler(req, res);
        } catch (e: any) {
          res.status(e.status ?? (e instanceof ZodError ? 400 : 500)).json({
            message: e.status
              ? e.message
              : e instanceof ZodError
                ? "Revisá los datos del formulario"
                : "No se pudo completar la conciliación; tus cobros no se modificaron",
          });
        }
      },
    );
  }
  route("post", "/preview", async (req, res) =>
    res.json(
      await withReadOnlyDatabaseTransaction(() =>
        preview(importInput.parse(req.body)),
      ),
    ),
  );
  route("post", "/imports", async (req, res) => {
    const input = importInput.parse(req.body),
      requestHash = hash(input);
    res.json(
      await withDatabaseTransaction(async () => {
        await lock();
        const [old] = await rows(
          sql`SELECT * FROM bank_statement_imports WHERE request_id=${input.requestId}`,
        );
        if (old) {
          if (old.request_hash !== requestHash)
            fail("Ese intento de importación ya se usó con otros datos");
          return {
            id: old.id,
            newCount: old.new_count,
            duplicateCount: old.duplicate_count,
          };
        }
        const p = await preview(input);
        if (p.errors.length) fail(p.errors.join("\n"), 400);
        const id = randomUUID(),
          { csv, requestId, ...layout } = input;
        await db.execute(
          sql`INSERT INTO bank_statement_imports(id,request_id,request_hash,account_key,account_label,currency,filename,raw_csv,layout,row_count,new_count,duplicate_count,created_by)VALUES(${id},${requestId},${requestHash},${accountKey(input.account)},${input.account},${input.currency},${input.filename},${csv},${JSON.stringify(layout)}::jsonb,${p.rows.length},${p.newCount},${p.duplicateCount},${actor(req)})`,
        );
        for (const r of p.rows.filter((r) => !r.duplicate))
          await db.execute(
            sql`INSERT INTO bank_statement_lines(id,import_id,account_key,currency,fingerprint,occurred_on,description,reference,amount,source_row)VALUES(${randomUUID()},${id},${accountKey(input.account)},${input.currency},${r.fingerprint},${r.date},${r.description},${r.reference},${r.amount},${r.row})`,
          );
        await audit(
          req,
          "create",
          id,
          "Importación de extracto sin movimientos financieros",
          {
            account: input.account,
            currency: input.currency,
            filename: input.filename,
            newCount: p.newCount,
            duplicateCount: p.duplicateCount,
          },
        );
        return { id, newCount: p.newCount, duplicateCount: p.duplicateCount };
      }),
    );
  });
  route("get", "/imports", async (_req, res) =>
    res.json(
      await rows(
        sql`SELECT id,account_label AS account,currency,filename,row_count AS "rowCount",new_count AS "newCount",duplicate_count AS "duplicateCount",created_by AS "createdBy",created_at AS "createdAt" FROM bank_statement_imports ORDER BY created_at DESC,id LIMIT 100`,
      ),
    ),
  );
  route("get", "/imports/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id),
      [r] = await rows(
        sql`SELECT * FROM bank_statement_imports WHERE id=${id}`,
      );
    if (!r) fail("Importación no encontrada", 404);
    res.json({
      id: r.id,
      csv: r.raw_csv,
      filename: r.filename,
      layout: r.layout,
    });
  });
  route("get", "/lines", async (req, res) => {
    const page = z.coerce
        .number()
        .int()
        .min(1)
        .max(100000)
        .parse(req.query.page ?? 1),
      search = z
        .string()
        .max(120)
        .parse(req.query.search ?? ""),
      account = z
        .string()
        .max(100)
        .parse(req.query.account ?? "");
    const from = bankDate.optional().parse(req.query.from || undefined),
      to = bankDate.optional().parse(req.query.to || undefined);
    if (from && to && from > to) fail("Revisá el rango de fechas", 400);
    const where = sql`true ${account ? sql`AND l.account_key=${accountKey(account)}` : sql``} ${from ? sql`AND l.occurred_on>=${from}::date` : sql``} ${to ? sql`AND l.occurred_on<=${to}::date` : sql``} ${search ? sql`AND concat_ws(' ',l.description,l.reference) ILIKE ${"%" + search + "%"}` : sql``}`;
    res.json(
      await withReadOnlyDatabaseTransaction(async () => {
        const [{ total }] = await rows(
            sql`SELECT count(*)::int AS total FROM bank_statement_lines l WHERE ${where}`,
          ),
          ids = await rows(
            sql`SELECT l.id FROM bank_statement_lines l WHERE ${where} ORDER BY l.occurred_on DESC,l.id LIMIT 25 OFFSET ${(page - 1) * 25}`,
          );
        const accounts = await rows(
          sql`SELECT DISTINCT account_key AS key,MIN(account_label) AS label FROM bank_statement_imports GROUP BY account_key ORDER BY label`,
        );
        return {
          total,
          page,
          items: await Promise.all(ids.map((r) => line(r.id))),
          accounts,
        };
      }),
    );
  });
  route("get", "/lines/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    res.json(
      await withReadOnlyDatabaseTransaction(async () => ({
        line: await line(id),
        groups: await groups(id),
      })),
    );
  });
  route("get", "/sources", async (req, res) => {
    const search = z
        .string()
        .max(120)
        .parse(req.query.search ?? ""),
      from = bankDate.parse(req.query.from),
      to = bankDate.parse(req.query.to),
      kind = z.enum(["all", "cash", "document"]).parse(req.query.kind ?? "all"),
      page = z.coerce
        .number()
        .int()
        .min(1)
        .max(100000)
        .parse(req.query.page ?? 1);
    if (from > to) fail("Revisá el rango de fechas", 400);
    res.json(
      await withReadOnlyDatabaseTransaction(async () => {
        const where = sql`s.date BETWEEN ${from}::date AND ${to}::date AND abs(s.amount)>COALESCE(u.used,0) ${kind !== "all" ? sql`AND s.kind=${kind}` : sql``} ${search ? sql`AND concat_ws(' ',s.label,s.reference,s.id) ILIKE ${"%" + search + "%"}` : sql``}`;
        const [{ total }] = await rows(
          sql`${sourcesCte()} SELECT count(*)::int AS total FROM sources s LEFT JOIN used u ON u.kind=s.kind AND u.source_id=s.id WHERE ${where}`,
        );
        const data = await rows(
          sql`${sourcesCte()} SELECT s.*,COALESCE(u.used,0)::text AS used FROM sources s LEFT JOIN used u ON u.kind=s.kind AND u.source_id=s.id WHERE ${where} ORDER BY s.date DESC,s.kind,s.id LIMIT 30 OFFSET ${(page - 1) * 30}`,
        );
        return { total, page, items: data.map(source) };
      }),
    );
  });
  route("post", "/reconcile", async (req, res) => {
    const input = reconciliationInput.parse(req.body),
      requestHash = hash(input);
    res.json(
      await withDatabaseTransaction(async () => {
        await lock();
        const [old] = await rows(
          sql`SELECT id,request_hash FROM bank_reconciliations WHERE request_id=${input.requestId}`,
        );
        if (old) {
          if (old.request_hash !== requestHash)
            fail("Ese intento ya confirmó otra conciliación");
          return { id: old.id };
        }
        if (
          new Set(input.sources.map((s) => s.kind + ":" + s.id)).size !==
          input.sources.length
        )
          fail("No repitas el mismo cobro o comprobante", 400);
        const l = await line(input.lineId),
          amount = cents(input.amount);
        if (l.excludedReason)
          fail("Volvé a incluir el movimiento antes de conciliarlo");
        if (
          Math.sign(amount) !== Math.sign(cents(l.amount)) ||
          Math.abs(amount) > Math.abs(cents(l.remaining))
        )
          fail("El importe supera lo que queda por conciliar en el extracto");
        const current = await getSources(input.sources);
        let net = 0;
        for (const s of input.sources) {
          const now = current.find((n) => n.kind === s.kind && n.id === s.id);
          if (!now || now.fingerprint !== s.fingerprint)
            fail(
              "Un cobro o comprobante cambió. Actualizá la consulta antes de confirmar",
            );
          if (cents(s.amount) > cents(now.remaining))
            fail(
              "Un importe ya fue utilizado en otra conciliación. Actualizá la consulta",
            );
          net += Math.sign(cents(now.amount)) * cents(s.amount);
        }
        if (!Number.isSafeInteger(net) || net !== amount)
          fail(
            "La suma de cobros menos las deducciones no coincide con el importe a conciliar. Podés dejar una observación y continuarlo después",
            400,
          );
        const id = randomUUID();
        await db.execute(
          sql`INSERT INTO bank_reconciliations(id,request_id,request_hash,line_id,amount,note,created_by)VALUES(${id},${input.requestId},${requestHash},${input.lineId},${input.amount},${input.note},${actor(req)})`,
        );
        for (const s of input.sources) {
          const original = current.find(
            (n) => n.kind === s.kind && n.id === s.id,
          )!;
          await db.execute(
            sql`INSERT INTO bank_reconciliation_sources(reconciliation_id,kind,source_id,amount,fingerprint,snapshot)VALUES(${id},${s.kind},${s.id},${s.amount},${s.fingerprint},${JSON.stringify(original)}::jsonb)`,
          );
        }
        await audit(
          req,
          "create",
          id,
          "Conciliación supervisada; cobros y gastos originales conservados",
          {
            lineId: input.lineId,
            amount: input.amount,
            sources: input.sources,
          },
        );
        return { id };
      }),
    );
  });
  route("post", "/reconciliations/:id/void", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id),
      { reason } = z
        .object({ reason: z.string().trim().min(3).max(1000) })
        .parse(req.body);
    await withDatabaseTransaction(async () => {
      await lock();
      const [r] = await rows(
        sql`SELECT * FROM bank_reconciliations WHERE id=${id}`,
      );
      if (!r) fail("Conciliación no encontrada", 404);
      if (r.voided_at) return;
      await db.execute(
        sql`UPDATE bank_reconciliations SET void_reason=${reason},voided_by=${actor(req)},voided_at=now() WHERE id=${id}`,
      );
      await audit(
        req,
        "update",
        id,
        "Conciliación deshecha; importes liberados para volver a vincular",
        { reason },
      );
    });
    res.json({ ok: true });
  });
  route("patch", "/lines/:id", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id),
      input = z
        .object({
          version: z.number().int().min(1),
          note: z.string().trim().max(1500),
          excludedReason: z.string().trim().min(3).max(1000).nullable(),
        })
        .strict()
        .parse(req.body);
    res.json(
      await withDatabaseTransaction(async () => {
        await lock();
        const l = await line(id);
        if (l.note === input.note && l.excludedReason === input.excludedReason)
          return l;
        if (l.version !== input.version)
          fail(
            "La observación cambió en otra computadora. Actualizá antes de guardar",
          );
        if (input.excludedReason && (await groups(id)).some((g) => !g.voidedAt))
          fail("Deshacé sus conciliaciones antes de excluir este movimiento");
        await db.execute(
          sql`UPDATE bank_statement_lines SET note=${input.note},excluded_reason=${input.excludedReason},version=version+1 WHERE id=${id}`,
        );
        await audit(
          req,
          "update",
          id,
          "Observación o exclusión de un movimiento del extracto",
          input,
        );
        return line(id);
      }),
    );
  });
}
