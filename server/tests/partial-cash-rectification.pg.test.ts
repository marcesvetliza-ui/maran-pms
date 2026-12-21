import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, beforeEach, describe, it, expect } from "vitest";
import pg from "pg";
import express from "express";
import type { Server } from "node:http";
import { CASH_TENDER_RECTIFICATIONS_SQL } from "../billing/cashTenderRectificationSchema";
import { CASH_CARD_RECTIFICATIONS_SQL } from "../billing/cashCardRectifications";
import { drizzle } from "drizzle-orm/node-postgres";
import { getAvailableReservationAdvancePayments } from "../../shared/reservationFolio";

// A private schema in an explicitly local test database. Never test mutations
// through a hotel connection, and never truncate the shared public fixtures.
const allowed = process.env.DATABASE_URL && ["127.0.0.1", "localhost"].includes(new URL(process.env.DATABASE_URL).hostname) && new URL(process.env.DATABASE_URL).pathname.endsWith("/maran_test");
const suite = allowed ? describe : describe.skip;
const schema = `partial_cash_${process.pid}_${Date.now()}`;
const fallbackSchema = `${schema}_fallback`;
const root = allowed ? new pg.Pool({ connectionString: process.env.DATABASE_URL }) : null;
let pool: pg.Pool, server: Server, base: string;
const tables = ["reservations", "payments", "sales_invoices", "cash_shifts", "cash_movements", "cash_closing_summaries", "folios", "folio_movements", "account_movements", "audit_logs", "sales_control_archive"];
async function api(path: string, body?: unknown, role = "admin", method = "POST") {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", "x-fixture-role": role }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: await r.json() };
}
async function state() {
  const result: Record<string, any[]> = {};
  for (const table of [...tables, "cash_tender_rectifications"]) result[table] = (await pool.query(`SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY to_jsonb(t)::text`)).rows;
  return result;
}
async function fixture() {
  const id = randomUUID();
  await pool.query(`INSERT INTO reservations(id,reservation_code,guest_id,room_id,room_type_id,check_in_date,check_out_date,status,created_at)
    VALUES($1::text,$1::text,$1::text,$1::text,$1::text,'2031-01-01','2031-01-02','checked_out',now())`, [id]);
  await pool.query(`INSERT INTO cash_shifts(id,area,shift_number,status,opened_at,closed_at) VALUES($1::text,'reception',452,'closed','2031-01-01 08:00','2031-01-01 20:00')`, [id]);
  const original = (await pool.query(`INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,monto_total,monto_acreditado,estado,reserva_id,reconciliation_status)
    VALUES('FB',5,907,'2031-01-01','Synthetic','Consumidor Final',355656,355656,49000,'parcial',$1::text,'conciliada') RETURNING id`, [id])).rows[0].id;
  await pool.query(`INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,monto_total,estado,reserva_id,nota_credito_id,reconciliation_status)
    VALUES('NCB',5,12,'2031-01-01','Synthetic','Consumidor Final',49000,49000,'emitida',$1::text,$2,'conciliada')`, [id, original]);
  const target = (await pool.query(`INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,monto_total,monto_acreditado,estado,reserva_id,cash_forma_pago,reconciliation_status,credit_reapplication_intent,cae)
    VALUES('FB',5,923,'2031-01-01','Synthetic','Consumidor Final',49000,49000,0,'emitida',$1::text,'efectivo','conciliada',$2::jsonb,'synthetic-preserved') RETURNING id`, [id, JSON.stringify({ operationId: randomUUID(), invoiceTotal: 49000, status: "completed", payments: [{ paymentId: id, amount: 49000 }], ordinaryAdvances: [], settlement: { destination: "none", amount: 0 } })])).rows[0].id;
  await pool.query(`INSERT INTO payments(id,reservation_id,amount,method,date,status,invoice_ref) VALUES($1::text,$1::text,355656,'tarjeta_credito','2031-01-01','active',$2)`, [id, JSON.stringify({ id: original, tipoComprobante: "FB", puntoVenta: 5, numero: 907, reapplications: [{ invoiceId: target, amount: 49000 }], fundingReleases: { [original]: 4900000 } })]);
  await pool.query("UPDATE sales_invoices SET payment_id=$1 WHERE id=$2", [id, original]);
  await pool.query(`INSERT INTO cash_movements(id,shift_id,area,source_type,source_id,payment_method,amount,movement_type,payment_id,created_at,receipt_number)
    VALUES($1::text,$1::text,'reception','reservation',$1::text,'credit_card',355656,'income',$1::text,'2031-01-01 12:00','original-receipt')`, [id]);
  await pool.query(`INSERT INTO cash_closing_summaries(shift_id,area,total_cash,total_credit_card,total_debit_card,total_transfer,total_mercadopago,total_general)
    VALUES($1::text,'reception',0,355656,0,0,0,355656)`, [id]);
  await pool.query(`INSERT INTO folios(id,codigo,entity_type,entity_id,total_charges,total_payments,balance,status) VALUES($1::text,$1::text,'reservation',$1::text,355656,355656,0,'closed')`, [id]);
  await pool.query(`INSERT INTO folio_movements(id,folio_id,type,amount,description,source_type,source_id,payment_method,cash_movement_id)
    VALUES($1::text,$1::text,'payment',355656,'Synthetic','payment',$1::text,'credit_card',$1::text)`, [id]);
  return { id, target, original, input: { method: "efectivo", reason: "Medio cargado incorrectamente", evidenceRef: "Confirmación del efectivo recibido" }, path: `/api/billing/invoices/${target}/tender-rectification` };
}
suite("partial tender correction through the authenticated administrative endpoint", () => {
  beforeAll(async () => {
    await root!.query(`CREATE SCHEMA "${schema}"; CREATE SCHEMA "${fallbackSchema}"`);
    // A same-named index in a later namespace must not satisfy readiness for
    // the selected table after its own unique index is removed.
    const fallback = new pg.Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${fallbackSchema}` });
    try { await fallback.query(CASH_TENDER_RECTIFICATIONS_SQL); } finally { await fallback.end(); }
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, options: `-c search_path=${schema},${fallbackSchema},public` });
    for (const table of tables) await pool.query(`CREATE TABLE "${schema}".${table} (LIKE public.${table} INCLUDING ALL)`);
    await pool.query(`CREATE SEQUENCE "${schema}".invoice_fixture_seq; CREATE SEQUENCE "${schema}".cash_movements_receipt_number_seq;
      ALTER TABLE "${schema}".sales_invoices ALTER COLUMN id SET DEFAULT nextval('"${schema}".invoice_fixture_seq')`);
    await pool.query(CASH_CARD_RECTIFICATIONS_SQL); await pool.query(CASH_TENDER_RECTIFICATIONS_SQL);
    const { registerCashTenderRectificationRoutes } = await import("../billing/cashTenderRectificationRoutes");
    const app = express(); app.use(express.json());
    app.use((req: any, _res, next) => { const role = req.headers["x-fixture-role"]; req.isAuthenticated = () => role !== "anonymous"; req.user = { id: "synthetic-actor", role, fullName: "Synthetic admin", username: "Synthetic" }; next(); });
    registerCashTenderRectificationRoutes(app, pool); server = app.listen(0, "127.0.0.1"); await new Promise<void>(r => server.once("listening", r));
    base = `http://127.0.0.1:${(server.address() as any).port}`;
  });
  beforeEach(async () => {
    await pool.query(`TRUNCATE ${[...tables, "cash_tender_rectifications", "cash_card_rectifications"].map(t => `"${schema}".${t}`).join(",")} CASCADE`);
  });
  afterAll(async () => { if (server) await new Promise<void>(r => server.close(() => r())); await pool?.end(); await root?.query(`DROP SCHEMA "${schema}" CASCADE; DROP SCHEMA "${fallbackSchema}" CASCADE`); await root?.end(); const { pool: globalPool } = await import("../db"); await globalPool.end(); });
  it("keeps preview read-only and restricts both write endpoints to authenticated administration", async () => {
    const f = await fixture(), before = await state();
    for (const [role, status] of [["anonymous", 401], ["reception", 403], ["jefe_recepcion", 403]] as const) {
      expect((await api(f.path + "/preview", f.input, role)).status).toBe(status);
      expect((await api(f.path, f.input, role)).status).toBe(status);
    }
    const review = await api(f.path + "/preview", f.input);
    expect(review.status).toBe(200); expect(review.body).toMatchObject({ amount: 49000, receiptTotal: 355656, remainingAmount: 306656, physicalCashCount: null, shiftNumber: 452 });
    expect(await state()).toEqual(before);
  });
  it("partitions only 49,000, preserves fiscal documents, total money, folio and closing, and replays safely", async () => {
    const f = await fixture(), before = await state(), review = await api(f.path + "/preview", f.input);
    expect(review.status).toBe(200);
    const body = { ...f.input, operationId: randomUUID(), previewHash: review.body.previewHash };
    const applied = await api(f.path, body); expect(applied.status).toBe(200);
    const after = await state();
    expect(after.payments).toHaveLength(2); expect(after.cash_movements).toHaveLength(2);
    const old = after.payments.find(p => p.row.id === f.id)!.row;
    expect(old).toMatchObject({ amount: 49000, method: "efectivo" });
    expect(after.payments.find(p => p.row.id !== f.id)!.row).toMatchObject({ amount: 306656, method: "tarjeta_credito", date: "2031-01-01" });
    expect(after.cash_movements.map(r => Number(r.row.amount)).reduce((a, b) => a + b, 0)).toBe(355656);
    expect(after.folios).toEqual(before.folios); expect(after.cash_closing_summaries).toEqual(before.cash_closing_summaries);
    expect(after.sales_invoices).toEqual(before.sales_invoices.map(entry => entry.row.id === f.target ? { row: { ...entry.row, cash_forma_pago_detalle: [{ method: "efectivo", amount: 49000 }] } } : entry));
    expect(after.cash_shifts).toEqual(before.cash_shifts); expect(after.account_movements).toEqual(before.account_movements);
    expect(after.cash_tender_rectifications[0].row.expected_after).toMatchObject({ efectivo: 4900000, tarjeta_credito: 30665600 });
    const { enrichCashDocumentEvidence } = await import("../cash-document-evidence");
    const classified = await enrichCashDocumentEvidence([{ id: f.id, sourceType: "reservation", sourceId: f.id, paymentId: f.id }], drizzle(pool));
    expect(classified[0]).toMatchObject({ documentClass: "fiscal", documentReference: "Factura B 0005-00000923" });
    const rest = await enrichCashDocumentEvidence([{ id: applied.body.ids.childCash, sourceType: "reservation", sourceId: f.id, paymentId: applied.body.ids.childPayment }], drizzle(pool));
    expect(rest[0]).toMatchObject({ documentClass: "fiscal", documentReference: "Factura B 0005-00000907" });
    expect((await api(f.path, body)).status).toBe(200); expect(await state()).toEqual(after);
    expect((await api(f.path, { ...body, reason: "Other reason" })).status).toBe(409); expect(await state()).toEqual(after);
    expect((await api(f.path, { ...body, operationId: randomUUID() })).status).toBe(409);
  });
  it("rejects stale previews and rolls back every write when the final audit fails", async () => {
    const f = await fixture(), review = await api(f.path + "/preview", f.input);
    await pool.query("UPDATE payments SET notes='changed' WHERE id=$1::text", [f.id]); const stale = await state();
    expect((await api(f.path, { ...f.input, operationId: randomUUID(), previewHash: review.body.previewHash })).status).toBe(409); expect(await state()).toEqual(stale);
    const fresh = await api(f.path + "/preview", f.input); expect(fresh.status).toBe(200);
    await pool.query(`CREATE FUNCTION "${schema}".reject_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic late failure'; END $$;
      CREATE TRIGGER reject_audit BEFORE INSERT ON "${schema}".audit_logs FOR EACH ROW EXECUTE FUNCTION "${schema}".reject_audit()`);
    const before = await state();
    expect((await api(f.path, { ...f.input, operationId: randomUUID(), previewHash: fresh.body.previewHash })).status).toBe(500);
    expect(await state()).toEqual(before);
    await pool.query(`DROP TRIGGER reject_audit ON "${schema}".audit_logs`);
  });
  it("serializes concurrent requests and permits one traced inverse without changing the closing", async () => {
    const f = await fixture(), before = await state(), review = await api(f.path + "/preview", f.input);
    const body = { ...f.input, operationId: randomUUID(), previewHash: review.body.previewHash };
    const results = await Promise.all([api(f.path, body), api(f.path, body)]); expect(results.map(r => r.status)).toEqual([200, 200]);
    expect((await pool.query("SELECT count(*) n FROM cash_tender_rectifications")).rows[0].n).toBe("1");
    const path = `/api/billing/tender-rectifications/${body.operationId}/undo`, undo = await api(path + "/preview", {});
    expect(undo.status).toBe(200);
    const inverse = { operationId: randomUUID(), previewHash: undo.body.previewHash, reason: "Synthetic reversal" };
    const reversed = await api(path, inverse); expect(reversed.status).toBe(200);
    const after = await state();
    expect(after.payments.find(r => r.row.id === f.id)).toEqual(before.payments[0]);
    expect(after.cash_movements.find(r => r.row.id === f.id)).toEqual(before.cash_movements[0]);
    expect(after.payments.filter(r => r.row.status === "active")).toHaveLength(1);
    expect(after.cash_movements.filter(r => !r.row.anulado)).toHaveLength(1);
    expect(after.folios).toEqual(before.folios); expect(after.cash_closing_summaries).toEqual(before.cash_closing_summaries); expect(after.sales_invoices).toEqual(before.sales_invoices);
    expect((await api(path, inverse)).status).toBe(200); expect(await state()).toEqual(after);
  });
  it("blocks undo if the remainder had subsequent use", async () => {
    const f = await fixture(), review = await api(f.path + "/preview", f.input), operationId = randomUUID();
    const applied = await api(f.path, { ...f.input, operationId, previewHash: review.body.previewHash }); expect(applied.status).toBe(200);
    await pool.query("UPDATE payments SET notes='subsequent movement' WHERE id=$1::text", [applied.body.ids.childPayment]);
    const before = await state(); expect((await api(`/api/billing/tender-rectifications/${operationId}/undo/preview`, {})).status).toBe(409); expect(await state()).toEqual(before);
  });
  it("supports successive NC/refacturing history while retaining all prior document identities", async () => {
    const f = await fixture();
    const old = (await pool.query(`INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,monto_total,monto_acreditado,estado,reserva_id,reconciliation_status)
      VALUES('FB',5,908,'2031-01-01','Synthetic','Consumidor Final',49000,49000,49000,'anulada',$1,'conciliada') RETURNING id`, [f.id])).rows[0].id;
    await pool.query(`INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,monto_total,estado,reserva_id,nota_credito_id,reconciliation_status)
      VALUES('NCB',5,13,'2031-01-01','Synthetic','Consumidor Final',49000,49000,'emitida',$1,$2,'conciliada')`, [f.id, old]);
    const ref = JSON.parse((await pool.query("SELECT invoice_ref FROM payments WHERE id=$1", [f.id])).rows[0].invoice_ref);
    ref.reapplications.unshift({ invoiceId: old, amount: 49000 }); ref.fundingReleases[String(old)] = 4900000;
    await pool.query("UPDATE payments SET invoice_ref=$2 WHERE id=$1", [f.id, JSON.stringify(ref)]);
    const before = await state(), review = await api(f.path + "/preview", f.input); expect(review.status).toBe(200);
    const result = await api(f.path, { ...f.input, operationId: randomUUID(), previewHash: review.body.previewHash }); expect(result.status).toBe(200);
    const preserved = JSON.parse((await pool.query("SELECT invoice_ref FROM payments WHERE id=$1", [f.id])).rows[0].invoice_ref);
    expect(preserved.reapplications).toEqual(ref.reapplications); expect(preserved.fundingReleases[String(old)]).toBe(4900000);
    expect((await state()).sales_invoices).toEqual(before.sales_invoices.map(entry => entry.row.id === f.target ? { row: { ...entry.row, cash_forma_pago_detalle: [{ method: "efectivo", amount: 49000 }] } } : entry));
  });
  it("preserves exact release capacity for a later NC of the original invoice and the replacement", async () => {
    const f = await fixture(), review = await api(f.path + "/preview", f.input);
    const applied = await api(f.path, { ...f.input, operationId: randomUUID(), previewHash: review.body.previewHash }); expect(applied.status).toBe(200);
    const { releaseReservationCredit } = await import("../billing/reservationCreditRelease");
    const database = drizzle(pool);
    const beforeCash = (await state()).cash_movements;
    const original = (await pool.query("SELECT * FROM sales_invoices WHERE id=$1::integer", [f.original])).rows[0];
    await releaseReservationCredit(database, original, { monto_total: 306656 });
    await pool.query("UPDATE sales_invoices SET monto_acreditado=monto_total,estado='anulada' WHERE id=$1::integer", [f.original]);
    let payments = (await pool.query("SELECT * FROM payments ORDER BY id")).rows;
    let invoices = (await pool.query("SELECT * FROM sales_invoices ORDER BY id")).rows;
    let free = getAvailableReservationAdvancePayments(payments, invoices);
    expect(free).toHaveLength(1); expect(free[0]).toMatchObject({ method: "tarjeta_credito", availableAdvanceAmount: 306656 });
    const target = invoices.find(i => i.id === f.target);
    await releaseReservationCredit(database, target, { monto_total: 49000 });
    await pool.query("UPDATE sales_invoices SET monto_acreditado=monto_total,estado='anulada' WHERE id=$1::integer", [f.target]);
    payments = (await pool.query("SELECT * FROM payments ORDER BY id")).rows; invoices = (await pool.query("SELECT * FROM sales_invoices ORDER BY id")).rows;
    free = getAvailableReservationAdvancePayments(payments, invoices);
    expect(free.map(p => [p.method, p.availableAdvanceAmount]).sort()).toEqual([["efectivo", 49000], ["tarjeta_credito", 306656]]);
    expect((await state()).cash_movements).toEqual(beforeCash);
  });
  it.each(["open-shift", "wrong-cash", "missing-folio-link", "pending-fiscal", "ambiguous-summary", "missing-schema-index"])("rejects %s without financial writes", async kind => {
    const f = await fixture();
    if (kind === "open-shift") await pool.query("UPDATE cash_shifts SET status='open'");
    if (kind === "wrong-cash") await pool.query("UPDATE cash_movements SET amount=1");
    if (kind === "missing-folio-link") await pool.query("UPDATE folio_movements SET cash_movement_id=NULL");
    if (kind === "pending-fiscal") await pool.query("UPDATE sales_invoices SET reconciliation_status='pendiente' WHERE id=$1::integer", [f.target]);
    if (kind === "ambiguous-summary") await pool.query("UPDATE cash_closing_summaries SET total_credit_card=1");
    if (kind === "missing-schema-index") await pool.query(`DROP INDEX "${schema}".cash_tender_rectifications_invoice_active`);
    const before = await state(), result = await api(f.path + "/preview", f.input);
    expect(result.status).toBe(kind === "missing-schema-index" ? 503 : 409); expect(await state()).toEqual(before);
    if (kind === "missing-schema-index") await pool.query(CASH_TENDER_RECTIFICATIONS_SQL);
  });
});
