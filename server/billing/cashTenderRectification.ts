import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { amountCents as cents, amountPesos as money, partitionReappliedReceipt, tenderRectificationInput, applyTenderRectificationInput, undoTenderRectificationInput } from "../../shared/partialCashRectification";
import { getAvailableReservationAdvanceTotal, parseReservationInvoiceRef } from "../../shared/reservationFolio";
import { normalizeToSpanishPaymentMethod } from "../payment-method";

type Actor = { id: string; name: string };
const fail = (message: string, statusCode = 409) => Object.assign(new Error(message), { statusCode });
const stable = (v: any): any => v instanceof Date ? v.toISOString() : Array.isArray(v) ? v.map(stable) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, stable(v[k])])) : v;
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(stable(v))).digest("hex");
const methods = ["efectivo", "tarjeta_credito", "tarjeta_debito", "transferencia", "mercadopago"];
const summaryKeys: Record<string, string> = { tarjeta_credito: "total_credit_card", tarjeta_debito: "total_debit_card", transferencia: "total_transfer", mercadopago: "total_mercadopago" };

async function transaction<T>(pool: Pool, action: (c: PoolClient) => Promise<T>, readOnly = false) {
  const c = await pool.connect();
  try {
    await c.query(readOnly ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN"); await c.query("SET LOCAL lock_timeout='5s'"); await c.query("SET LOCAL statement_timeout='15s'");
    const ready = (await c.query(`SELECT to_regclass('cash_tender_rectifications') IS NOT NULL AND EXISTS(
      SELECT 1 FROM pg_index WHERE indrelid=to_regclass('cash_tender_rectifications')
        AND indexrelid=to_regclass('cash_tender_rectifications_invoice_active') AND indisvalid AND indisunique) AS ok`)).rows[0];
    if (!ready?.ok) throw fail("La rectificación parcial no está disponible: falta verificar su migración.", 503);
    const result = await action(c); await c.query("COMMIT"); return result;
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
}
async function context(c: PoolClient, invoiceId: number, lock = true) {
  const initial = (await c.query("SELECT reserva_id FROM sales_invoices WHERE id=$1", [invoiceId])).rows[0];
  if (!initial?.reserva_id) throw fail("La factura debe pertenecer a una reserva.");
  const id = initial.reserva_id;
  if (lock && !(await c.query("SELECT pg_try_advisory_xact_lock(hashtext($1)) AS locked", [`folio-invoice:${id}`])).rows[0]?.locked)
    throw fail("Hay otra operación sobre el folio. Reintentá la misma revisión.");
  const reservation = (await c.query(`SELECT * FROM reservations WHERE id=$1 ${lock ? "FOR UPDATE" : ""}`, [id])).rows[0];
  if (!reservation || reservation.group_id || ["cancelled", "no_show"].includes(reservation.status)) throw fail("La reserva no admite esta rectificación individual.");
  if (lock) await c.query(`SELECT cs.id FROM cash_shifts cs JOIN cash_movements cm ON cm.shift_id=cs.id
    JOIN payments p ON p.id=cm.payment_id WHERE p.reservation_id=$1 ORDER BY cs.id FOR UPDATE OF cs`, [id]);
  const folios = (await c.query(`SELECT * FROM folios WHERE entity_type='reservation' AND entity_id=$1 ${lock ? "FOR UPDATE" : ""}`, [id])).rows;
  const payments = (await c.query(`SELECT * FROM payments WHERE reservation_id=$1 ORDER BY id ${lock ? "FOR UPDATE" : ""}`, [id])).rows;
  const invoices = (await c.query(`SELECT * FROM sales_invoices WHERE reserva_id=$1 ORDER BY id ${lock ? "FOR UPDATE" : ""}`, [id])).rows;
  const invoice = invoices.find(row => Number(row.id) === invoiceId);
  if ((await c.query("SELECT 1 FROM sales_control_archive WHERE kind='invoice' AND record_id=$1", [String(invoiceId)])).rowCount)
    throw fail("El comprobante está archivado; requiere revisión administrativa.");
  if (!invoice || !["emitida", "parcial"].includes(invoice.estado) || invoice.center_settlement_area ||
      !["FA", "FB", "FC", "FT", "FM", "FMB"].includes(invoice.tipo_comprobante) ||
      invoices.some(row => row.estado === "autorizacion_pendiente" || (row.reconciliation_status && !["conciliada", "no_aplica"].includes(row.reconciliation_status))))
    throw fail("Hay una emisión o conciliación fiscal pendiente. No se modificó Caja.");
  if ((await c.query("SELECT to_regclass('payment_funding.scopes') AS t")).rows[0]?.t &&
      (await c.query("SELECT 1 FROM payment_funding.scopes WHERE kind='reservation' AND id=$1", [id])).rowCount)
    throw fail("Esta reserva usa el motor de financiación completo; corregí desde ese circuito.");
  return { id, reservation, folios, payments, invoices, invoice };
}
async function receipt(c: PoolClient, ctx: Awaited<ReturnType<typeof context>>, lock = true) {
  const linked = ctx.payments.filter(p => {
    const ref = parseReservationInvoiceRef(p.invoice_ref);
    return p.status === "active" && ref?.reapplications?.some((a: any) => String(a.invoiceId) === String(ctx.invoice.id));
  });
  if (linked.length !== 1) throw fail("No se identifica un único cobro reaplicado a esta factura.");
  const payment = linked[0], partition = partitionReappliedReceipt(payment, ctx.invoice, ctx.invoices);
  const cashRows = (await c.query(`SELECT * FROM cash_movements WHERE payment_id=$1 AND NOT anulado ${lock ? "FOR UPDATE" : ""}`, [payment.id])).rows;
  const movements = (await c.query(`SELECT m.* FROM folio_movements m WHERE m.source_type='payment' AND m.source_id=$1 AND m.type='payment'
    AND NOT EXISTS(SELECT 1 FROM folio_movements v WHERE v.type='void' AND v.voided_movement_id=m.id) ${lock ? "FOR UPDATE OF m" : ""}`, [payment.id])).rows;
  const cash = cashRows[0], movement = movements[0], oldMethod = normalizeToSpanishPaymentMethod(payment.method);
  if (ctx.folios.length !== 1 || cashRows.length !== 1 || movements.length !== 1 || !methods.includes(oldMethod) ||
      cash.source_type !== "reservation" || cash.source_id !== ctx.id || !["recepcion", "reception"].includes(cash.area) ||
      cash.movement_type !== "income" || movement.folio_id !== ctx.folios[0].id || movement.cash_movement_id !== cash.id ||
      cents(cash.amount) !== partition.total || cents(movement.amount) !== partition.total ||
      normalizeToSpanishPaymentMethod(cash.payment_method) !== oldMethod || normalizeToSpanishPaymentMethod(movement.payment_method) !== oldMethod)
    throw fail("El vínculo entre pago, Caja y folio requiere revisión por IDs.");
  if ((await c.query("SELECT 1 FROM account_movements WHERE payment_id=$1 LIMIT 1", [payment.id])).rowCount)
    throw fail("El cobro tiene vínculos de Cuenta Corriente; requiere su conciliación específica.");
  if ((await c.query("SELECT 1 FROM cash_movements WHERE source_type='comprobante' AND source_id=$1 AND NOT anulado LIMIT 1", [String(ctx.invoice.id)])).rowCount)
    throw fail("La factura ya tiene otro movimiento propio en Caja.");
  return { payment, cash, movement, oldMethod, partition };
}
function expected(movements: any[]) {
  const result: Record<string, number> = Object.fromEntries(methods.map(m => [m, 0]));
  for (const m of movements) {
    const method = normalizeToSpanishPaymentMethod(m.payment_method);
    if (method in result && m.movement_type !== "informational") {
      if (!["income", "expense"].includes(m.movement_type)) throw fail("Hay movimientos de Caja que requieren conciliación.");
      result[method] += cents(m.amount) * (m.movement_type === "expense" ? -1 : 1);
    }
  }
  if (Object.values(result).some(n => !Number.isSafeInteger(n))) throw fail("Los importes del turno requieren revisión.");
  return result;
}
async function closing(c: PoolClient, shiftId: string, lock = true) {
  const shift = (await c.query(`SELECT * FROM cash_shifts WHERE id=$1 ${lock ? "FOR UPDATE" : ""}`, [shiftId])).rows[0];
  if (shift?.status !== "closed") throw fail("Esta acción es para un turno cerrado. Usá la corrección ordinaria si continúa abierto.");
  const summaries = (await c.query(`SELECT s.* FROM cash_closing_summaries s WHERE shift_id=$1
    AND NOT EXISTS(SELECT 1 FROM sales_control_archive a WHERE a.kind='cash_closing' AND a.record_id=s.id)
    ${lock ? "FOR UPDATE OF s" : ""}`, [shiftId])).rows;
  if (summaries.length !== 1) throw fail("El cierre original no es unívoco.");
  const movements = (await c.query(`SELECT m.* FROM cash_movements m WHERE shift_id=$1 AND NOT anulado
    AND NOT EXISTS(SELECT 1 FROM sales_control_archive a WHERE a.kind='cash_movement' AND a.record_id=m.id) ORDER BY id ${lock ? "FOR UPDATE OF m" : ""}`, [shiftId])).rows;
  const previous = (await c.query(`SELECT * FROM cash_tender_rectifications WHERE shift_id=$1 ORDER BY revision DESC LIMIT 1 ${lock ? "FOR UPDATE" : ""}`, [shiftId])).rows[0];
  const before = expected(movements), summary = summaries[0];
  if (previous) {
    if (hash(previous.original_summary) !== hash(summary) || hash(previous.expected_after) !== hash(before)) throw fail("El turno cambió desde la última rectificación. Requiere conciliación.");
  } else {
    // total_cash can be a counted amount OR the calculated expected amount in
    // legacy closings. Preserve it literally; never infer a physical recount.
    const cards = (await c.query("SELECT card_after FROM cash_card_rectifications WHERE shift_id=$1 ORDER BY revision DESC LIMIT 1", [shiftId])).rows[0]?.card_after;
    for (const [method, key] of Object.entries(summaryKeys)) {
      if (before[method] !== (cards && method in cards ? Number(cards[method]) : cents(summary[key] || 0))) throw fail("Los movimientos no coinciden con los medios del cierre verificable.");
    }
  }
  return { shift, summary, movements, previous, before, revision: Number(previous?.revision || 0) + 1 };
}
async function plan(c: PoolClient, invoiceId: number, input: ReturnType<typeof tenderRectificationInput.parse>, lock = true) {
  const ctx = await context(c, invoiceId, lock), source = await receipt(c, ctx, lock);
  if (source.oldMethod === input.method) throw fail("El cobro ya tiene ese medio registrado.");
  if ((await c.query("SELECT 1 FROM cash_tender_rectifications WHERE invoice_id=$1 AND kind='apply' AND reversed_at IS NULL", [invoiceId])).rowCount)
    throw fail("Esta factura ya tiene una rectificación. Revisá su historial antes de volver a cambiarla.");
  const close = await closing(c, source.cash.shift_id, lock);
  if (!close.movements.some(m => m.id === source.cash.id)) throw fail("El movimiento no está vigente en el turno propietario.");
  const after = { ...close.before, [source.oldMethod]: close.before[source.oldMethod] - source.partition.selected, [input.method]: close.before[input.method] + source.partition.selected };
  if (Object.values(after).some(n => n < 0) || Object.values(after).reduce((s, n) => s + n, 0) !== Object.values(close.before).reduce((s, n) => s + n, 0)) throw fail("La rectificación no conserva el total del turno.");
  const previewHash = hash({ input, ctx, source, close });
  return { ctx, source, close, preview: { previewHash, invoiceId, shiftId: close.shift.id, shiftNumber: close.shift.shift_number,
    revision: close.revision, amount: Number(money(source.partition.selected)), receiptTotal: Number(money(source.partition.total)),
    remainingAmount: Number(money(source.partition.remainder)), oldMethod: source.oldMethod, newMethod: input.method,
    before: close.before, after, physicalCashCount: null, originalClosingCash: close.summary.total_cash, reason: input.reason, evidenceRef: input.evidenceRef } };
}
export async function previewCashTenderRectification(pool: Pool, invoiceId: number, raw: unknown) {
  const input = tenderRectificationInput.parse(raw);
  return transaction(pool, async c => (await plan(c, invoiceId, input, false)).preview, true);
}
async function assertConservation(c: PoolClient, ctx: Awaited<ReturnType<typeof context>>, close: Awaited<ReturnType<typeof closing>>, after: Record<string, number>) {
  const payments = (await c.query("SELECT * FROM payments WHERE reservation_id=$1 ORDER BY id", [ctx.id])).rows;
  const total = (rows: any[]) => rows.filter(p => p.status === "active").reduce((sum, p) => sum + cents(p.amount), 0);
  const invoices = (await c.query("SELECT * FROM sales_invoices WHERE reserva_id=$1 ORDER BY id", [ctx.id])).rows;
  const fiscal = (rows: any[]) => rows.map(i => ({ ...i, cash_forma_pago: null, cash_forma_pago_detalle: null }));
  const current = (await c.query(`SELECT m.* FROM cash_movements m WHERE shift_id=$1 AND NOT anulado
    AND NOT EXISTS(SELECT 1 FROM sales_control_archive a WHERE a.kind='cash_movement' AND a.record_id=m.id) ORDER BY id`, [close.shift.id])).rows;
  const summary = (await c.query("SELECT * FROM cash_closing_summaries WHERE id=$1", [close.summary.id])).rows[0];
  const folios = (await c.query("SELECT * FROM folios WHERE entity_type='reservation' AND entity_id=$1 ORDER BY id", [ctx.id])).rows;
  if (total(payments) !== total(ctx.payments) || cents(getAvailableReservationAdvanceTotal(payments, invoices)) !== cents(getAvailableReservationAdvanceTotal(ctx.payments, ctx.invoices)) ||
      hash(fiscal(invoices)) !== hash(fiscal(ctx.invoices)) || hash(summary) !== hash(close.summary) || hash(folios) !== hash(ctx.folios) || hash(expected(current)) !== hash(after))
    throw fail("La rectificación no conserva los pagos, la cobertura, el folio o el cierre. No se guardó ningún cambio.");
}
async function sources(c: PoolClient, ids: { payment: string; cash: string; movement: string; childPayment?: string; childCash?: string; childMovement?: string }) {
  return { payment: (await c.query("SELECT * FROM payments WHERE id=$1", [ids.payment])).rows[0],
    cash: (await c.query("SELECT * FROM cash_movements WHERE id=$1", [ids.cash])).rows[0],
    movement: (await c.query("SELECT * FROM folio_movements WHERE id=$1", [ids.movement])).rows[0],
    ...(ids.childPayment ? { childPayment: (await c.query("SELECT * FROM payments WHERE id=$1", [ids.childPayment])).rows[0],
      childCash: (await c.query("SELECT * FROM cash_movements WHERE id=$1", [ids.childCash])).rows[0],
      childMovement: (await c.query("SELECT * FROM folio_movements WHERE id=$1", [ids.childMovement])).rows[0] } : {}) };
}
export async function applyCashTenderRectification(pool: Pool, invoiceId: number, raw: unknown, actor: Actor) {
  const { operationId, previewHash, ...input } = applyTenderRectificationInput.parse(raw);
  const fingerprint = hash({ invoiceId, input, actor: actor.id });
  return transaction(pool, async c => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext('cash-tender-rectification'),hashtext($1))", [operationId]);
    const retry = (await c.query("SELECT * FROM cash_tender_rectifications WHERE operation_id=$1", [operationId])).rows[0];
    if (retry) {
      if (retry.fingerprint !== fingerprint || retry.kind !== "apply") throw fail("La operación ya fue usada con otros datos.");
      return { ...retry.result, reversed: Boolean(retry.reversed_at) };
    }
    const p = await plan(c, invoiceId, input);
    if (p.preview.previewHash !== previewHash) throw fail("Cambió el pago o el cierre. Volvé a revisar antes de confirmar.");
    const { payment, cash, movement, partition } = p.source;
    const ids = { payment: payment.id, cash: cash.id, movement: movement.id,
      ...(partition.remainder ? { childPayment: randomUUID(), childCash: randomUUID(), childMovement: randomUUID() } : {}) };
    const beforeState = { payment, cash, movement, invoice: p.ctx.invoice, invoices: p.ctx.invoices, folio: p.ctx.folios[0] };
    const selectedRef = { ...partition.selectedRef, cashRectificationOperationId: operationId };
    await c.query("UPDATE payments SET amount=$2,method=$3,invoice_ref=$4 WHERE id=$1", [payment.id, money(partition.selected), input.method, JSON.stringify(selectedRef)]);
    const label = `${p.ctx.invoice.tipo_comprobante} ${String(p.ctx.invoice.punto_venta).padStart(5, "0")}-${String(p.ctx.invoice.numero).padStart(8, "0")}`;
    await c.query("UPDATE cash_movements SET amount=$2,payment_method=$3,source_label=$4 WHERE id=$1", [cash.id, money(partition.selected), input.method, `${cash.source_label || "Cobro de reserva"} — rectificación parcial ${label}`]);
    await c.query("UPDATE folio_movements SET amount=$2,payment_method=$3 WHERE id=$1", [movement.id, money(partition.selected), input.method]);
    if (partition.remainder) {
      await c.query(`INSERT INTO payments(id,reservation_id,amount,method,date,reference,received_by,notes,billing_target,company_id,agency_id,status,invoice_ref)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'active',$12)`, [ids.childPayment, p.ctx.id, money(partition.remainder), p.source.oldMethod, payment.date,
        payment.reference, payment.received_by, `${payment.notes || ""}\nDesglose del cobro ${payment.id}; rectificación ${operationId}. No es un cobro nuevo.`, payment.billing_target, payment.company_id, payment.agency_id, JSON.stringify({ ...partition.remainingRef, cashRectificationOperationId: operationId })]);
      await c.query(`INSERT INTO cash_movements(id,shift_id,area,source_type,source_id,source_label,payment_method,amount,movement_type,registered_by,payment_id,created_at,receipt_type,receipt_number)
        VALUES($1,$2,$3,'reservation',$4,$5,$6,$7,'income',$8,$9,$10,$11,nextval('cash_movements_receipt_number_seq')::text)`,
      [ids.childCash, cash.shift_id, cash.area, p.ctx.id, `${cash.source_label || "Cobro de reserva"} — resto del cobro ${cash.id}; sin ingreso nuevo`, cash.payment_method, money(partition.remainder), cash.registered_by, ids.childPayment, cash.created_at, cash.receipt_type]);
      await c.query(`INSERT INTO folio_movements(id,folio_id,type,amount,description,source_type,source_id,payment_method,cash_movement_id,registered_by,created_at)
        VALUES($1,$2,'payment',$3,$4,'payment',$5,$6,$7,$8,$9)`, [ids.childMovement, movement.folio_id, money(partition.remainder), `Desglose del cobro ${payment.id}; resto conservado`, ids.childPayment, payment.method, ids.childCash, movement.registered_by, movement.created_at]);
    }
    await c.query("UPDATE sales_invoices SET cash_forma_pago=$2,cash_forma_pago_detalle=$3::jsonb WHERE id=$1", [invoiceId, input.method, JSON.stringify([{ method: input.method, amount: p.preview.amount }])]);
    await assertConservation(c, p.ctx, p.close, p.preview.after);
    const afterInvoices = (await c.query("SELECT * FROM sales_invoices WHERE reserva_id=$1 ORDER BY id", [p.ctx.id])).rows;
    const afterState = { ...await sources(c, ids), invoice: afterInvoices.find(i => Number(i.id) === invoiceId), invoices: afterInvoices };
    const result = { ...p.preview, operationId, ids };
    await c.query(`INSERT INTO cash_tender_rectifications(operation_id,kind,invoice_id,reservation_id,payment_id,cash_movement_id,shift_id,revision,fingerprint,
      original_summary,original_state,after_state,expected_before,expected_after,old_method,new_method,amount,remaining_amount,reason,evidence_ref,actor_id,operator,result)
      VALUES($1,'apply',$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb,$14,$15,$16,$17,$18,$19,$20,$21,$22::jsonb)`,
    [operationId, invoiceId, p.ctx.id, payment.id, cash.id, cash.shift_id, p.close.revision, fingerprint, JSON.stringify(p.close.summary), JSON.stringify(beforeState), JSON.stringify(afterState),
      JSON.stringify(p.preview.before), JSON.stringify(p.preview.after), p.source.oldMethod, input.method, money(partition.selected), money(partition.remainder), input.reason, input.evidenceRef, actor.id, actor.name, JSON.stringify(result)]);
    await audit(c, operationId, actor, "Rectificación parcial de medio de cobro; total y cierre original conservados", result);
    return result;
  });
}
async function audit(c: PoolClient, id: string, actor: Actor, description: string, details: unknown) {
  await c.query(`INSERT INTO audit_logs(action,module,entity_type,entity_id,description,details,user_id,user_name,timestamp)
    VALUES('update','billing','cash_tender_rectification',$1,$2,$3::jsonb,$4,$5,now())`, [id, description, JSON.stringify(details), actor.id, actor.name]);
}
async function undoPlan(c: PoolClient, id: string, lock = true) {
  const row = (await c.query("SELECT * FROM cash_tender_rectifications WHERE operation_id=$1", [id])).rows[0];
  if (!row || row.kind !== "apply") throw fail("Rectificación no encontrada.", 404);
  const ctx = await context(c, row.invoice_id, lock), close = await closing(c, row.shift_id, lock);
  if (row.reversed_at) throw fail("Esta rectificación ya fue deshecha.");
  const latestActive = (await c.query("SELECT operation_id FROM cash_tender_rectifications WHERE shift_id=$1 AND kind='apply' AND reversed_at IS NULL ORDER BY revision DESC LIMIT 1", [row.shift_id])).rows[0];
  if (latestActive?.operation_id !== id) throw fail("Para deshacer, comenzá por la última rectificación vigente del turno.");
  const live = { ...await sources(c, row.result.ids), invoice: ctx.invoice, invoices: ctx.invoices };
  if (hash(live) !== hash(row.after_state) || hash(ctx.folios[0]) !== hash(row.original_state.folio)) throw fail("El cobro, sus aplicaciones o el folio tuvieron movimientos posteriores. Requiere conciliación antes de deshacer.");
  const preview = { previewHash: hash({ row, live, ctx, close }), shiftNumber: close.shift.shift_number,
    before: close.before, after: row.expected_before, amount: Number(row.amount), revision: close.revision };
  return { row, close, ctx, preview };
}
export async function previewUndoCashTender(pool: Pool, id: string) { return transaction(pool, async c => (await undoPlan(c, id, false)).preview, true); }
export async function undoCashTender(pool: Pool, id: string, raw: unknown, actor: Actor) {
  const input = undoTenderRectificationInput.parse(raw), fingerprint = hash({ id, input: { reason: input.reason }, actor: actor.id });
  return transaction(pool, async c => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext('cash-tender-rectification'),hashtext($1))", [input.operationId]);
    const retry = (await c.query("SELECT * FROM cash_tender_rectifications WHERE operation_id=$1", [input.operationId])).rows[0];
    if (retry) { if (retry.fingerprint !== fingerprint || retry.reverses_operation_id !== id) throw fail("Operación ya usada con otros datos."); return retry.result; }
    const p = await undoPlan(c, id), r = p.row, b = r.original_state;
    if (input.previewHash !== p.preview.previewHash) throw fail("La rectificación cambió. Revisá nuevamente antes de deshacer.");
    const child = r.after_state.childPayment;
    if (child) {
      await c.query("UPDATE payments SET status='anulado',motivo_anulacion=$2,anulado_por=$3,anulado_at=now() WHERE id=$1", [child.id, input.reason, actor.name]);
      await c.query("UPDATE cash_movements SET anulado=true,motivo_anulacion=$2,anulado_por=$3,anulado_at=now() WHERE id=$1", [r.after_state.childCash.id, input.reason, actor.name]);
      await c.query(`INSERT INTO folio_movements(id,folio_id,type,amount,description,source_type,source_id,voided_movement_id,registered_by)
        VALUES($1,$2,'void',$3,$4,'financial_correction',$5,$6,$7)`, [randomUUID(), b.movement.folio_id, money(-cents(child.amount)), `Deshacer desglose: ${input.reason}`, input.operationId, r.after_state.childMovement.id, actor.name]);
    }
    await c.query("UPDATE payments SET amount=$2,method=$3,invoice_ref=$4 WHERE id=$1", [b.payment.id, b.payment.amount, b.payment.method, b.payment.invoice_ref]);
    await c.query("UPDATE cash_movements SET amount=$2,payment_method=$3,source_label=$4 WHERE id=$1", [b.cash.id, b.cash.amount, b.cash.payment_method, b.cash.source_label]);
    await c.query("UPDATE folio_movements SET amount=$2,payment_method=$3 WHERE id=$1", [b.movement.id, b.movement.amount, b.movement.payment_method]);
    await c.query("UPDATE sales_invoices SET cash_forma_pago=$2,cash_forma_pago_detalle=$3::jsonb WHERE id=$1", [r.invoice_id, b.invoice.cash_forma_pago, b.invoice.cash_forma_pago_detalle == null ? null : JSON.stringify(b.invoice.cash_forma_pago_detalle)]);
    await assertConservation(c, p.ctx, p.close, p.preview.after);
    const result = { ...p.preview, operationId: input.operationId, reversedOperationId: id };
    await c.query(`INSERT INTO cash_tender_rectifications(operation_id,kind,reverses_operation_id,invoice_id,reservation_id,payment_id,cash_movement_id,shift_id,revision,fingerprint,
      original_summary,original_state,after_state,expected_before,expected_after,old_method,new_method,amount,remaining_amount,reason,evidence_ref,actor_id,operator,result)
      VALUES($1,'undo',$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb,$14::jsonb,$15,$16,$17,$18,$19,$20,$21,$22,$23::jsonb)`,
    [input.operationId, id, r.invoice_id, r.reservation_id, r.payment_id, r.cash_movement_id, r.shift_id, p.close.revision, fingerprint,
      JSON.stringify(r.original_summary), JSON.stringify(r.after_state), JSON.stringify(b), JSON.stringify(p.preview.before), JSON.stringify(p.preview.after), r.new_method, r.old_method,
      r.amount, r.remaining_amount, input.reason, r.evidence_ref, actor.id, actor.name, JSON.stringify(result)]);
    await c.query("UPDATE cash_tender_rectifications SET reversed_at=now() WHERE operation_id=$1", [id]);
    await audit(c, input.operationId, actor, "Rectificación parcial deshecha sin devolución ni cambio del cierre original", result);
    return result;
  });
}
