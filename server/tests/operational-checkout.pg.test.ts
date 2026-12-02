import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import {
  completeOperationalCheckout,
  operationalCheckoutReview,
} from "../operationalCheckout";
import { addDays } from "../channex/ari";
import { calendarNights } from "@shared/nightlyPricing";
import { storage } from "../db-storage";

const url = process.env.DATABASE_URL;
const enabled = !!url && process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true";
if (
  enabled &&
  (!["localhost", "127.0.0.1"].includes(new URL(url!).hostname) ||
    !/test/i.test(new URL(url!).pathname))
)
  throw Error("Disposable local test database required");
const pool = enabled ? new pg.Pool({ connectionString: url }) : null;
const actor = {
  id: "operational-checkout-test",
  username: "Synthetic reception",
};
async function fixture() {
  const id = randomUUID();
  const day = (
    await pool!.query(
      "SELECT (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date::text AS day",
    )
  ).rows[0].day;
  const from = addDays(day, -2),
    to = addDays(day, 3),
    nights = calendarNights(from, to).map((date) => ({
      date,
      rateCents: 16600000,
      discountCents: 0,
    }));
  await pool!.query(
    "INSERT INTO room_types(id,code,name) VALUES($1::text,$1::text,'Departure test')",
    [id],
  );
  await pool!.query(
    "INSERT INTO rooms(id,room_number,room_type_id,status) VALUES($1::text,$1::text,$1::text,'occupied')",
    [id],
  );
  await pool!.query(
    "INSERT INTO guests(id,first_name,last_name) VALUES($1::text,'Synthetic','Guest')",
    [id],
  );
  await pool!.query(
    `INSERT INTO reservations(id,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,nights,status,total_room_amount,pricing_scheme,nightly_pricing,pricing_revision,created_at)
 VALUES($1::text,$1::text,$1::text,$1::text,$1::text,$2,$3,5,'checked_in',830000,'nightly_v1',$4,0,now())`,
    [id, from, to, JSON.stringify(nights)],
  );
  await pool!.query(
    "INSERT INTO charges(id,reservation_id,description,amount,date,category) VALUES($1::text,$3,'Cochera',37500,$4,'otros'),($2,$3,'Restaurante',167200.03,$4,'restaurant')",
    [`${id}-parking`, `${id}-extras`, id, day],
  );
  await pool!.query(
    "INSERT INTO payments(id,reservation_id,amount,method,date,status) VALUES($1::text,$1::text,867500,'tarjeta_credito',$2,'active')",
    [id, day],
  );
  await pool!.query(
    `INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,monto_total,estado,reserva_id,source_charge_amounts)
 VALUES('FA',999,floor(random()*100000000)::int,$2,'Synthetic','Responsable Inscripto',867500,867500,'emitida',$1::text,$3)`,
    [
      id,
      day,
      JSON.stringify(
        Object.fromEntries(
          nights.map((n) => [`accommodation:${n.date}`, 166000]),
        ),
      ),
    ],
  );
  return id;
}
async function request(id: string) {
  const r = await operationalCheckoutReview(id);
  return {
    operationId: randomUUID(),
    expectedBalance: r.balance,
    expectedScheduledDeparture: r.scheduledDeparture,
    acknowledgeBalance: true,
    acknowledgeEarlyDeparture: r.earlyDeparture,
  };
}
async function money(id: string) {
  const result: any = {};
  for (const [table, key] of [
    ["payments", "reservation_id"],
    ["charges", "reservation_id"],
    ["sales_invoices", "reserva_id"],
    ["account_movements", "reservation_id"],
    ["cash_movements", "source_id"],
    ["folios", "entity_id"],
  ])
    result[table] = (
      await pool!.query(
        `SELECT to_jsonb(t) AS data FROM ${table} t WHERE ${key}=$1::text ORDER BY id`,
        [id],
      )
    ).rows;
  result.pricing = (
    await pool!.query(
      "SELECT check_in_date,check_out_date,nights,total_room_amount,nightly_pricing,pricing_revision FROM reservations WHERE id=$1::text",
      [id],
    )
  ).rows;
  return result;
}
async function clean(id: string) {
  for (const [table, key] of [
    ["audit_logs", "entity_id"],
    ["reservation_changelog", "reservation_id"],
    ["account_movements", "reservation_id"],
    ["cash_movements", "source_id"],
    ["sales_invoices", "reserva_id"],
    ["charges", "reservation_id"],
    ["payments", "reservation_id"],
  ])
    await pool!.query(`DELETE FROM ${table} WHERE ${key}=$1::text`, [id]);
  await pool!.query(
    "DELETE FROM folio_movements WHERE folio_id IN(SELECT id FROM folios WHERE entity_id=$1::text)",
    [id],
  );
  await pool!.query("DELETE FROM folios WHERE entity_id=$1::text", [id]);
  await pool!.query("DELETE FROM reservations WHERE id=$1::text", [id]);
  await pool!.query("DELETE FROM rooms WHERE id=$1::text", [id]);
  await pool!.query("DELETE FROM room_types WHERE id=$1::text", [id]);
  await pool!.query("DELETE FROM guests WHERE id=$1::text", [id]);
}
describe.skipIf(!enabled)(
  "operational departure preserving contracted nights and outstanding balances",
  () => {
    afterAll(async () => {
      await pool?.end();
      const { pool: app } = await import("../db");
      await app.end();
    });
    it("closes an early billed stay with the exact 206 balance, leaving every financial record unchanged", async () => {
      const id = await fixture();
      try {
        const review = await operationalCheckoutReview(id);
        expect(review).toMatchObject({
          balance: "167200.03",
          earlyDeparture: true,
          pendingFiscal: false,
        });
        const before = await money(id),
          r = await completeOperationalCheckout(id, await request(id), actor);
        expect(r).toMatchObject({
          success: true,
          alreadyClosed: false,
          balance: "167200.03",
        });
        expect(await money(id)).toEqual(before);
        const saved = (
          await pool!.query(
            "SELECT status,checked_out_at FROM reservations WHERE id=$1::text",
            [id],
          )
        ).rows[0];
        expect(saved.status).toBe("checked_out");
        expect(saved.checked_out_at).toBeInstanceOf(Date);
        expect(
          (
            await pool!.query("SELECT status FROM rooms WHERE id=$1::text", [
              id,
            ])
          ).rows[0].status,
        ).toBe("dirty");
        const audit = (
          await pool!.query(
            "SELECT details FROM audit_logs WHERE entity_id=$1::text AND details::jsonb ? 'operationalCheckoutId'",
            [id],
          )
        ).rows;
        expect(audit).toHaveLength(1);
        expect(JSON.parse(audit[0].details)).toMatchObject({
          balance: "167200.03",
          earlyDeparture: true,
        });
      } finally {
        await clean(id);
      }
    });
    it("frees Planning after an early checkout and assigns the next guest without changing the billed stay", async () => {
      const id = await fixture();
      let arrivalId: string | undefined;
      const guestId = `${id}-arrival`;
      try {
        const today = (await import("../db-storage")).getArgentinaToday();
        const old = (await storage.getReservation(id))!;
        await pool!.query("UPDATE reservations SET early_check_in=true,late_check_out=true WHERE id=$1", [id]);
        const before = await money(id);
        await completeOperationalCheckout(id, await request(id), actor);
        const planning = await storage.getPlanningData(old.checkInDate, old.checkOutDate);
        expect(planning.cellReservations[id][addDays(today, -1)]).toBe(id);
        expect(planning.cellReservations[id][today]).toBeUndefined();
        expect(planning.occupancy[id][planning.days.indexOf(today)]).toBe("available");
        // A previously contracted late check-out must not block unused nights either.
        expect(planning.occupancy[id][planning.days.indexOf(old.checkOutDate)]).toBe("available");
        expect(await storage.checkOverbooking(id, today, old.checkOutDate)).toBe(false);
        await pool!.query("INSERT INTO guests(id,first_name,last_name) VALUES($1,'Next','Synthetic guest')", [guestId]);
        const arrival = await storage.createReservation({
          reservationCode: `${id}-arrival`, guestId, roomId: id, roomTypeId: id,
          checkInDate: today, checkOutDate: old.checkOutDate,
          nights: 3, status: "confirmed", numberOfGuests: 1, createdAt: new Date(),
          baseRatePerNight: "100.00", finalRatePerNight: "100.00", totalRoomAmount: "300.00",
        } as any);
        arrivalId = arrival.id;
        await storage.updateReservation(arrival.id, { status: "checked_in" });
        const nextPlan = await storage.getPlanningData(old.checkInDate, old.checkOutDate);
        expect(nextPlan.cellReservations[id][today]).toBe(arrival.id);
        expect(nextPlan.cellReservations[id][addDays(today, -1)]).toBe(id);
        expect(await storage.checkOverbooking(id, today, old.checkOutDate)).toBe(true);
        expect((await storage.getReservation(id))!.status).toBe("checked_out");
        expect(await money(id)).toEqual(before);
      } finally {
        if (arrivalId) {
          await pool!.query("DELETE FROM audit_logs WHERE entity_id=$1", [arrivalId]);
          await pool!.query("DELETE FROM reservations WHERE id=$1", [arrivalId]);
        }
        await pool!.query("DELETE FROM guests WHERE id=$1", [guestId]);
        await clean(id);
      }
    });
    it("preserves group ownership and its pending master invoice when closing one room", async () => {
      const id = await fixture(),
        group = randomUUID();
      try {
        await pool!.query(
          "INSERT INTO groups(id,group_code,name,check_in_date,check_out_date,status,created_at) SELECT $2::text,$2::text,'Synthetic group',check_in_date,check_out_date,'inhouse',now() FROM reservations WHERE id=$1",
          [id, group],
        );
        await pool!.query(
          "INSERT INTO group_reservation_links(id,group_id,reservation_id) VALUES($1,$2,$3)",
          [randomUUID(), group, id],
        );
        await pool!.query(
          "UPDATE sales_invoices SET reserva_id=NULL,group_id=$2,estado='autorizacion_pendiente' WHERE reserva_id=$1",
          [id, group],
        );
        const master = (
          await pool!.query(
            "SELECT to_jsonb(si) AS data FROM sales_invoices si WHERE group_id=$1",
            [group],
          )
        ).rows;
        expect(await operationalCheckoutReview(id)).toMatchObject({
          groupId: group,
          pendingFiscal: true,
          balance: "167200.03",
        });
        const before = await money(id);
        await completeOperationalCheckout(id, await request(id), actor);
        expect(await money(id)).toEqual(before);
        expect(
          (
            await pool!.query(
              "SELECT to_jsonb(si) AS data FROM sales_invoices si WHERE group_id=$1",
              [group],
            )
          ).rows,
        ).toEqual(master);
      } finally {
        await pool!.query("DELETE FROM sales_invoices WHERE group_id=$1", [
          group,
        ]);
        await pool!.query(
          "DELETE FROM group_reservation_links WHERE group_id=$1",
          [group],
        );
        await clean(id);
        await pool!.query("DELETE FROM groups WHERE id=$1", [group]);
      }
    });
    it("releases occupancy even when another booking overlaps the remaining contracted nights", async () => {
      const id = await fixture(),
        next = randomUUID();
      try {
        await pool!.query(
          "INSERT INTO reservations(id,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,nights,status,total_room_amount,created_at) SELECT $2::text,$2::text,guest_id,room_type_id,room_id,check_out_date-1,check_out_date,1,'confirmed',100,now() FROM reservations WHERE id=$1",
          [id, next],
        );
        const before = await money(id);
        await completeOperationalCheckout(id, await request(id), actor);
        expect(await money(id)).toEqual(before);
        expect(
          (
            await pool!.query("SELECT status FROM reservations WHERE id=$1", [
              next,
            ])
          ).rows[0].status,
        ).toBe("confirmed");
      } finally {
        await pool!.query("DELETE FROM reservations WHERE id=$1", [next]);
        await clean(id);
      }
    });
    it("keeps the normal voucher-consumption lifecycle and does not consume it twice on retry", async () => {
      const id = await fixture();
      let voucherId: string | undefined;
      try {
        const voucher = await storage.createGiftVoucher({
          voucherCode: await storage.generateVoucherCode(),
          area: "alojamiento",
          description: "Synthetic departure voucher",
          valueType: "monetario",
          valueAmount: "1000.00",
          buyerName: "Synthetic",
          status: "activo",
        } as any);
        voucherId = voucher.id;
        await storage.applyGiftVoucher(
          voucher.id,
          "reservation",
          id,
          1000,
          actor.username,
        );
        await pool!.query(
          "UPDATE reservations SET voucher_id=$2,voucher_applied_amount=1000 WHERE id=$1",
          [id, voucher.id],
        );
        const before = await money(id),
          body = await request(id);
        await completeOperationalCheckout(id, body, actor);
        expect((await storage.getGiftVoucher(voucher.id))?.status).toBe(
          "utilizado",
        );
        const events = (
          await pool!.query(
            "SELECT * FROM gift_voucher_events WHERE voucher_id=$1 ORDER BY id",
            [voucher.id],
          )
        ).rows;
        await completeOperationalCheckout(id, body, actor);
        expect(
          (
            await pool!.query(
              "SELECT * FROM gift_voucher_events WHERE voucher_id=$1 ORDER BY id",
              [voucher.id],
            )
          ).rows,
        ).toEqual(events);
        expect(await money(id)).toEqual(before);
      } finally {
        if (voucherId) {
          await pool!.query(
            "DELETE FROM gift_voucher_events WHERE voucher_id=$1",
            [voucherId],
          );
          await pool!.query(
            "DELETE FROM gift_voucher_applications WHERE voucher_id=$1",
            [voucherId],
          );
          await pool!.query(
            "UPDATE reservations SET voucher_id=NULL WHERE id=$1",
            [id],
          );
          await pool!.query("DELETE FROM gift_vouchers WHERE id=$1", [
            voucherId,
          ]);
        }
        await clean(id);
      }
    });
    it("preserves unresolved fiscal authorizations while allowing operational departure", async () => {
      const id = await fixture();
      try {
        await pool!.query(
          "UPDATE sales_invoices SET estado='autorizacion_pendiente',reconciliation_status='requiere_revision' WHERE reserva_id=$1::text",
          [id],
        );
        expect((await operationalCheckoutReview(id)).pendingFiscal).toBe(true);
        const before = await money(id);
        expect(
          (await completeOperationalCheckout(id, await request(id), actor))
            .success,
        ).toBe(true);
        expect(await money(id)).toEqual(before);
      } finally {
        await clean(id);
      }
    });
    it.each(["0.00", "-100.00"])(
      "preserves a settled or credit balance (%s) without refunding or compensating",
      async (balance) => {
        const id = await fixture();
        try {
          await pool!.query(
            "UPDATE payments SET amount=$2 WHERE reservation_id=$1::text",
            [id, balance === "0.00" ? "1034700.03" : "1034800.03"],
          );
          expect((await operationalCheckoutReview(id)).balance).toBe(balance);
          const before = await money(id);
          await completeOperationalCheckout(id, await request(id), actor);
          expect(await money(id)).toEqual(before);
        } finally {
          await clean(id);
        }
      },
    );
    it("handles concurrent clicks and a lost response exactly once; an old confirmation cannot close a reopened stay", async () => {
      const id = await fixture();
      try {
        const body = await request(id),
          before = await money(id);
        const results = await Promise.all([
          completeOperationalCheckout(id, body, actor),
          completeOperationalCheckout(id, body, actor),
        ]);
        expect(results.filter((r) => r.alreadyClosed)).toHaveLength(1);
        expect(
          (
            await pool!.query(
              "SELECT id FROM reservation_changelog WHERE reservation_id=$1::text AND tipo='checkout'",
              [id],
            )
          ).rows,
        ).toHaveLength(1);
        expect(await money(id)).toEqual(before);
        await pool!.query(
          "UPDATE reservations SET status='checked_in',checked_out_at=NULL WHERE id=$1::text",
          [id],
        );
        await expect(
          completeOperationalCheckout(id, body, actor),
        ).rejects.toThrow("reabierta");
        expect(
          (
            await pool!.query(
              "SELECT status FROM reservations WHERE id=$1::text",
              [id],
            )
          ).rows[0].status,
        ).toBe("checked_in");
      } finally {
        await clean(id);
      }
    });
    it("requires an updated balance and explicit early-departure acknowledgement before committing", async () => {
      const id = await fixture();
      try {
        const body = await request(id);
        await expect(
          completeOperationalCheckout(
            id,
            { ...body, acknowledgeEarlyDeparture: false },
            actor,
          ),
        ).rejects.toThrow("salida anticipada");
        await pool!.query(
          "UPDATE charges SET amount=amount+10 WHERE id=$1::text",
          [`${id}-extras`],
        );
        await expect(
          completeOperationalCheckout(id, body, actor),
        ).rejects.toThrow("cambiaron");
        expect(
          (
            await pool!.query(
              "SELECT status FROM reservations WHERE id=$1::text",
              [id],
            )
          ).rows[0].status,
        ).toBe("checked_in");
      } finally {
        await clean(id);
      }
    });
    it("rolls back the room and reservation if recording the departure history fails", async () => {
      const id = await fixture(),
        fn = `reject_departure_${id.replaceAll("-", "")}`;
      try {
        await pool!.query(
          `CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.reservation_id='${id}' AND NEW.tipo='checkout' THEN RAISE EXCEPTION 'Synthetic history failure'; END IF; RETURN NEW; END$$`,
        );
        await pool!.query(
          `CREATE TRIGGER ${fn} BEFORE INSERT ON reservation_changelog FOR EACH ROW EXECUTE FUNCTION ${fn}()`,
        );
        const before = await money(id);
        await expect(
          completeOperationalCheckout(id, await request(id), actor),
        ).rejects.toThrow("Synthetic history failure");
        expect(await money(id)).toEqual(before);
        expect(
          (
            await pool!.query(
              "SELECT status FROM reservations WHERE id=$1::text",
              [id],
            )
          ).rows[0].status,
        ).toBe("checked_in");
        expect(
          (
            await pool!.query("SELECT status FROM rooms WHERE id=$1::text", [
              id,
            ])
          ).rows[0].status,
        ).toBe("occupied");
      } finally {
        await pool!.query(
          `DROP TRIGGER IF EXISTS ${fn} ON reservation_changelog`,
        );
        await pool!.query(`DROP FUNCTION IF EXISTS ${fn}()`);
        await clean(id);
      }
    });
  },
);
