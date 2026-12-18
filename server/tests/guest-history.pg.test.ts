import express from "express";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("../auth", () => ({ requireAuth: (req: any, res: any, next: any) => req.headers["x-test-auth"] === "yes" ? next() : res.sendStatus(401) }));

const suite = process.env.DATABASE_URL ? describe : describe.skip;
suite("guest history: completed stays, invoice/NC chain and exact holder ownership", () => {
  let pool: any, storage: any, server: any, base: string;
  const prefix = "guest-history-" + randomUUID();
  const guest = prefix + "guest", other = prefix + "other", stay = prefix + "stay", otherStay = prefix + "other-stay", future = prefix + "future";
  let original: number, credit: number, replacement: number, foreign: number;
  let before: any;
  async function snapshot() {
    return {
      reservations: (await pool.query("SELECT * FROM reservations WHERE id=ANY($1::varchar[]) ORDER BY id", [[stay, otherStay, future]])).rows,
      invoices: (await pool.query("SELECT * FROM sales_invoices WHERE reserva_id=ANY($1::varchar[]) ORDER BY id", [[stay, otherStay]])).rows,
      movements: (await pool.query("SELECT * FROM account_movements WHERE entity_id=$1 ORDER BY id", [guest])).rows,
    };
  }
  async function get(id: string, auth = true) {
    const response = await fetch(`${base}/api/guests/${id}/history`, { headers: auth ? { "x-test-auth": "yes" } : {} });
    return { response, body: response.status === 200 ? await response.json() : null };
  }
  beforeAll(async () => {
    ({ pool } = await import("../db")); ({ storage } = await import("../db-storage"));
    await pool.query("INSERT INTO guests(id,first_name,last_name) VALUES($1,'Nombre','Igual'),($2,'Nombre','Igual')", [guest, other]);
    for (const [id, owner, start, end, status] of [[stay, guest, "2001-01-01", "2001-01-03", "checked_out"], [otherStay, other, "2001-01-01", "2001-01-03", "checked_out"], [future, guest, "2099-01-01", "2099-01-03", "confirmed"]]) {
      await pool.query("INSERT INTO reservations(id,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,nights,total_room_amount,base_rate_per_night,final_rate_per_night,status,created_at) VALUES($1::text,$1::text,$2,$3,$3,$4,$5,2,100,50,50,$6,now())", [id, owner, prefix, start, end, status]);
    }
    const point = 20000 + Math.floor(Math.random() * 60000);
    async function invoice(type: string, number: number, owner: string, recipient: string, status = "emitida", note: number | null = null, intent: any = null) {
      const result = await pool.query("INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,monto_total,estado,reserva_id,nota_credito_id,credit_reapplication_intent) VALUES($1,$2,$3,'2001-01-03',$4,'Consumidor Final',100,100,$5,$6,$7,$8) RETURNING id", [type, point, number, recipient, status, owner, note, intent]);
      return Number(result.rows[0].id);
    }
    original = await invoice("FB", 11, stay, "Nombre Igual", "anulada");
    credit = await invoice("NCB", 9, stay, "Nombre Igual", "emitida", original);
    // Some legacy originals also store the NC id; that is not a replacement link.
    await pool.query("UPDATE sales_invoices SET nota_credito_id=$2 WHERE id=$1", [original, credit]);
    replacement = await invoice("FB", 13, stay, "Empresa de prueba", "emitida", null, { correctionOriginalInvoiceId: original });
    foreign = await invoice("FB", 14, otherStay, "Nombre Igual");
    await pool.query("INSERT INTO account_movements(entity_type,entity_id,date,type,description,amount,reservation_id,reference) VALUES('guest',$1,'2001-01-03','cargo','Factura original',100,$2,'FB-00000011'),('guest',$1,'2001-01-04','pago','Nota de crédito',-100,$2,'NCB-00000009')", [guest, stay]);
    before = await snapshot();
    const { registerGuestHistoryRoute } = await import("../routes/guest-history");
    const app = express(); registerGuestHistoryRoute(app);
    server = app.listen(0, "127.0.0.1"); await new Promise<void>(resolve => server.once("listening", resolve)); base = `http://127.0.0.1:${server.address().port}`;
  });
  afterAll(async () => {
    if (server) await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.query("DELETE FROM account_movements WHERE entity_id=$1", [guest]);
    await pool.query("DELETE FROM sales_invoices WHERE reserva_id=ANY($1::varchar[])", [[stay, otherStay]]);
    await pool.query("DELETE FROM reservations WHERE id=ANY($1::varchar[])", [[stay, otherStay, future]]);
    await pool.query("DELETE FROM guests WHERE id=ANY($1::varchar[])", [[guest, other]]);
  });
  it("finds a completed past stay that is absent from the operational reservation list", async () => {
    expect((await storage.getReservations()).some((r: any) => r.id === stay)).toBe(false);
    const { response, body } = await get(guest);
    expect(response.status).toBe(200);
    expect(body.reservations.map((r: any) => r.id)).toEqual([future, stay]);
    expect(body.documents.map((d: any) => d.id)).toEqual([original, credit, replacement]);
    expect(body.documents.find((d: any) => d.id === credit).originalInvoiceId).toBe(original);
    expect(body.documents.find((d: any) => d.id === original).originalInvoiceId).toBeNull();
    expect(body.documents.find((d: any) => d.id === replacement)).toMatchObject({ originalInvoiceId: original, recipient: "Empresa de prueba", reservationId: stay });
  });
  it("does not merge same-name guests or attach their documents by matching amount", async () => {
    const { body } = await get(other);
    expect(body.reservations.map((r: any) => r.id)).toEqual([otherStay]);
    expect(body.documents.map((d: any) => d.id)).toEqual([foreign]);
  });
  it("preserves all history and the zero guest account balance while reading", async () => {
    await get(guest); await get(guest);
    expect(await snapshot()).toEqual(before);
    expect(Number(await storage.getAccountBalance("guest", guest))).toBe(0);
    expect(await storage.getAccountMovements("guest", guest)).toHaveLength(2);
  });
  it("requires authentication and does not return another account for an unknown guest", async () => {
    expect((await get(guest, false)).response.status).toBe(401);
    expect((await get(prefix + "missing")).response.status).toBe(404);
  });
});
