import express from "express";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../auth", () => ({
  requireAuth: (_req: any, _res: any, next: any) => next(),
  requirePermission: () => (_req: any, _res: any, next: any) => next(),
  requireRole: () => (_req: any, _res: any, next: any) => next(),
}));
const configured = !!process.env.DATABASE_URL;
if (configured) {
  const url = new URL(process.env.DATABASE_URL!);
  if (
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    !url.pathname.includes("test")
  )
    throw Error("Cuenta corriente: se requiere una base local de pruebas.");
}
const suite = configured ? describe : describe.skip;
const pool = configured
  ? new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 3 })
  : null;
let server: any, base: string;
async function get(path: string) {
  const response = await fetch(base + path);
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(200);
  return body as any;
}
async function fixture(run: (f: any) => Promise<void>) {
  const id = randomUUID(),
    batch = randomUUID(),
    stay = randomUUID(),
    guest = randomUUID(),
    roomType = randomUUID(),
    room = randomUUID();
  const movements: Record<string, string> = {},
    invoiceIds: number[] = [];
  const point = 20000 + Math.floor(Math.random() * 60000);
  try {
    await pool!.query(
      "INSERT INTO companies(id,razon_social,cuil_cuit) VALUES($1,'Empresa de prueba de saldo','30999999990')",
      [id],
    );
    for (const [key, amount, number, archived] of [
      ["stay", 144000, null, false],
      ["invoice350", 147000, 350, false],
      ["invoice351", 147000, 351, false],
      ["invoice520", 588000, 520, false],
      ["payment", -294000, null, false],
      ["oldCharge", 990000, null, true],
      ["oldPayment", -153000, null, true],
    ] as const) {
      const movement = randomUUID(),
        operation = randomUUID();
      movements[key] = movement;
      await pool!.query(
        "INSERT INTO account_movements(id,entity_type,entity_id,date,type,description,amount,reference) VALUES($1,'company',$2,'2026-11-26',$3,$4,$5,$6)",
        [
          movement,
          id,
          amount > 0 ? "cargo" : "pago",
          number ? "Anticipo FB — Empresa" : "Movimiento de prueba",
          amount,
          number ? "credit-operation:" + operation : null,
        ],
      );
      if (number) {
        const invoice = await pool!.query(
          "INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,monto_total,estado,recipient_entity_type,recipient_entity_id,credit_reapplication_intent) VALUES('FB',$1,$2,'2026-11-26','Empresa de prueba','Exento',$3,$3,'emitida','company',$4,$5) RETURNING id",
          [
            point,
            number,
            amount,
            id,
            JSON.stringify({ operationId: operation }),
          ],
        );
        invoiceIds.push(invoice.rows[0].id);
      }
      if (archived)
        await pool!.query(
          "INSERT INTO sales_control_archive(kind,record_id,batch_id) VALUES('account_movement',$1,$2)",
          [movement, batch],
        );
    }
    for (const cargo of [movements.invoice350, movements.invoice351])
      await pool!.query(
        "INSERT INTO account_movement_allocations(pago_id,cargo_id,amount) VALUES($1,$2,147000)",
        [movements.payment, cargo],
      );
    // A company reservation with an outstanding folio is not an authorization
    // to create CC debt just because someone opens the payment selector.
    await pool!.query(
      "INSERT INTO guests(id,first_name,last_name) VALUES($1,'Ana','Prueba')",
      [guest],
    );
    await pool!.query(
      "INSERT INTO room_types(id,code,name,max_occupancy) VALUES($1,$2,'Prueba de cuenta',2)",
      [roomType, roomType],
    );
    await pool!.query(
      "INSERT INTO rooms(id,room_number,room_type_id,status) VALUES($1,$2,$3,'available')",
      [room, "test-" + room, roomType],
    );
    await pool!.query(
      "INSERT INTO reservations(id,reservation_code,guest_id,company_id,room_type_id,room_id,check_in_date,check_out_date,status,total_room_amount,created_at) VALUES($1,$2,$3,$4,$5,$6,'2026-12-01','2026-12-02','confirmed',999,now())",
      [stay, stay, guest, id, roomType, room],
    );
    await run({ id, movements, point, stay });
  } finally {
    await pool!.query(
      "DELETE FROM account_movement_allocations WHERE cargo_id IN(SELECT id FROM account_movements WHERE entity_id=$1)",
      [id],
    );
    await pool!.query("DELETE FROM sales_control_archive WHERE batch_id=$1", [
      batch,
    ]);
    await pool!.query("DELETE FROM account_movements WHERE entity_id=$1", [id]);
    await pool!.query("DELETE FROM sales_invoices WHERE id=ANY($1::int[])", [
      invoiceIds,
    ]);
    await pool!.query("DELETE FROM reservations WHERE id=$1", [stay]);
    await pool!.query("DELETE FROM guests WHERE id=$1", [guest]);
    await pool!.query("DELETE FROM rooms WHERE id=$1", [room]);
    await pool!.query("DELETE FROM room_types WHERE id=$1", [roomType]);
    await pool!.query("DELETE FROM companies WHERE id=$1", [id]);
  }
}
suite(
  "Empresa: saldo, movimientos y comprobantes pendientes coherentes",
  () => {
    beforeAll(async () => {
      const app = express();
      app.use(express.json());
      (await import("../routes/guests")).registerGuestsRoutes(app);
      server = app.listen(0, "127.0.0.1");
      await new Promise<void>((resolve) => server.once("listening", resolve));
      base = `http://127.0.0.1:${server.address().port}`;
    });
    afterAll(async () => {
      if (server)
        await new Promise<void>((resolve) => server.close(() => resolve()));
      await pool?.end();
    });
    it("el saldo es 732000 y coincide con el historial y resumen, excluyendo 837000 archivados", () =>
      fixture(async (f) => {
        const account = await get(`/api/companies/${f.id}/account`);
        expect(account.movements).toHaveLength(5);
        expect(account.balance).toBe(732000);
        expect(account.reservationBalance).toBe(account.balance);
        expect(account.balance).toBe(
          account.movements.reduce(
            (sum: number, m: any) => sum + Number(m.amount),
            0,
          ),
        );
        const { storage } = await import("../db-storage");
        expect(await storage.getAccountBalance("company", f.id)).toBe(
          account.balance,
        );
        const summary = await storage.getAccountSummary();
        expect(summary.companies.find((c) => c.id === f.id)?.balance).toBe(
          account.balance,
        );
      }));
    it("el selector identifica la factura 520 y conserva fuera las 350 y 351 ya pagadas", () =>
      fixture(async (f) => {
        const pending = await get(
          `/api/companies/${f.id}/account/pending-charges`,
        );
        expect(pending.map((m: any) => m.id).sort()).toEqual(
          [f.movements.stay, f.movements.invoice520].sort(),
        );
        const invoice = pending.find(
          (m: any) => m.id === f.movements.invoice520,
        );
        expect(invoice).toMatchObject({
          amount: "588000.00",
          saldoPendiente: 588000,
          invoiceDisplay: { type: "FB", pointOfSale: f.point, number: 520 },
        });
        const account = await get(`/api/companies/${f.id}/account`);
        for (const key of ["invoice350", "invoice351"])
          expect(
            account.movements.find((m: any) => m.id === f.movements[key])
              .saldoPendiente,
          ).toBe(0);
        expect(
          pending.reduce((sum: number, m: any) => sum + m.saldoPendiente, 0),
        ).toBe(732000);
      }));
    it("abrir reiteradamente el selector no crea deuda desde reservas ni modifica facturas o aplicaciones", () =>
      fixture(async (f) => {
        const stored = async () => ({
          movements: (
            await pool!.query(
              "SELECT * FROM account_movements WHERE entity_id=$1 ORDER BY id",
              [f.id],
            )
          ).rows,
          allocations: (
            await pool!.query(
              "SELECT * FROM account_movement_allocations WHERE pago_id=$1 ORDER BY id",
              [f.movements.payment],
            )
          ).rows,
          invoices: (
            await pool!.query(
              "SELECT * FROM sales_invoices WHERE recipient_entity_id=$1 ORDER BY id",
              [f.id],
            )
          ).rows,
        });
        const before = await stored();
        await get(`/api/companies/${f.id}/account/pending-charges`);
        await get(`/api/companies/${f.id}/account/pending-charges`);
        expect(await stored()).toEqual(before);
      }));
  },
);
