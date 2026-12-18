import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("../db", () => ({ db: {} }));
import { hydrateReservationPaymentInvoiceReferences } from "../billing/reservationPaymentInvoiceEvidence";
import { canInvoiceReservationPayment, formatReservationInvoiceRef } from "@shared/reservationFolio";

const suite = process.env.DATABASE_URL ? describe : describe.skip;
suite("legacy reservation invoice references: exact ownership, read-only", () => {
  let pool: pg.Pool, client: pg.PoolClient, executor: ReturnType<typeof drizzle>;
  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    client = await pool.connect(); executor = drizzle(client);
    await client.query("BEGIN");
    await client.query(`CREATE TEMP TABLE sales_invoices (
      id integer, reserva_id text, tipo_comprobante text, punto_venta integer, numero integer,
      estado text, cae text, cae_fecha_vto text, monto_total numeric, monto_acreditado numeric
    );
    INSERT INTO sales_invoices VALUES
      (1,'own','FB',5,870,'emitida','synthetic',NULL,347000,0),
      (2,'another','FB',5,871,'emitida','synthetic',NULL,347000,0),
      (3,'own','FB',5,872,'anulada','synthetic',NULL,347000,347000),
      (4,'own','FB',5,0,'autorizacion_pendiente',NULL,NULL,347000,0),
      (5,'own','FB',5,873,'descartada',NULL,NULL,347000,0),
      (6,'own','NCB',5,874,'emitida','synthetic',NULL,347000,0);`);
  });
  afterAll(async () => { if (client) { await client.query("ROLLBACK"); client.release(); } await pool?.end(); });
  it("reproduces an ID-only CC reference that exists but cannot produce a badge, then hydrates it without mutating it", async () => {
    const payment = { id: "cc", method: "cuenta_corriente", amount: "347000.00", invoiceRef: JSON.stringify({ id: 1, operationId: "original-operation", reapplications: [{ invoiceId: 8, amount: 100 }] }) };
    const before = structuredClone(payment);
    expect(formatReservationInvoiceRef(payment.invoiceRef)).toBeNull();
    const [result] = await hydrateReservationPaymentInvoiceReferences("own", [payment], executor);
    expect(formatReservationInvoiceRef(result.invoiceRef)).toBe("FB 0005-00000870");
    expect(JSON.parse(String(result.invoiceRef))).toMatchObject({ id: 1, operationId: "original-operation", reapplications: [{ invoiceId: 8, amount: 100 }] });
    expect(canInvoiceReservationPayment(result)).toBe(false);
    expect(payment).toEqual(before);
    expect(result.amount).toBe(payment.amount);
  });
  it.each([2, 5, 6, 999, 2_147_483_648])("does not accept invoice %s from another owner, a discarded draft, NC or absent record", async id => {
    const [result] = await hydrateReservationPaymentInvoiceReferences("own", [{ invoiceRef: JSON.stringify({ id }) }], executor);
    expect(result.invoiceLinkFailed).toBe(true);
    expect(canInvoiceReservationPayment(result)).toBe(false);
  });
  it("distinguishes a credited original and a pending authorization from a missing invoice", async () => {
    const result: any[] = await hydrateReservationPaymentInvoiceReferences("own", [{ invoiceRef: '{"id":3}' }, { invoiceRef: '{"id":4}' }], executor);
    expect(result[0].invoiceDisplay).toMatchObject({ estado: "anulada", montoAcreditado: "347000" });
    expect(result[1].pendingAuthorization).toMatchObject({ estado: "autorizacion_pendiente" });
    expect(result.every(payment => !canInvoiceReservationPayment(payment))).toBe(true);
  });
  it("does not attach a same-room invoice to a payment with no reference, and flags malformed references", async () => {
    const blank = { id: "unlinked", invoiceRef: null };
    const result = await hydrateReservationPaymentInvoiceReferences("own", [blank, { invoiceRef: "invalid JSON" }], executor);
    expect(result[0]).toEqual(blank);
    expect(result[1]).toMatchObject({ invoiceLinkFailed: true });
  });
});
