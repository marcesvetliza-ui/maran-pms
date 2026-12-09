import { randomUUID } from "node:crypto";
import express from "express";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { storage } from "../db-storage";
import { calendarNights } from "@shared/nightlyPricing";
const url = process.env.DATABASE_URL;
if (
  url &&
  (!["localhost", "127.0.0.1"].includes(new URL(url).hostname) ||
    !/test/.test(new URL(url).pathname))
)
  throw Error("Requires a local disposable test database");
const suite = url ? describe : describe.skip,
  pool = url ? new pg.Pool({ connectionString: url }) : null;
let server: any,
  base: string,
  authenticated = true,
  role = "admin";
async function fixture(
  action: (f: any) => Promise<void>,
  options: { cancelled?: number; active?: number; blocks?: boolean } = {},
) {
  const f: any = {
    group: randomUUID(),
    type: randomUUID(),
    otherType: randomUUID(),
    guest: randomUUID(),
    otherGuest: randomUUID(),
    block: randomUUID(),
    otherBlock: randomUUID(),
    res: [],
    active: [],
    rooms: [],
    otherRooms: [],
  };
  const cancelled = options.cancelled ?? 2,
    active = options.active ?? 1,
    blocks = options.blocks ?? true;
  try {
    for (const id of [f.type, f.otherType])
      await pool!.query(
        "INSERT INTO room_types(id,code,name) VALUES($1::text,$1::text,'Synthetic category')",
        [id],
      );
    await pool!.query(
      "INSERT INTO groups(id,group_code,name,status,check_in_date,check_out_date,created_at) VALUES($1::text,$1::text,'Synthetic recovery','confirmed','2031-03-10','2031-03-12',now())",
      [f.group],
    );
    await pool!.query(
      "INSERT INTO guests(id,first_name,last_name,codigo) VALUES($1,'Group','Placeholder',$2),($3,'Other','Person',NULL)",
      [f.guest, `GROUP-${f.group}`, f.otherGuest],
    );
    for (let i = 0; i < cancelled + 2; i++) {
      const id = randomUUID();
      f.rooms.push(id);
      await pool!.query(
        "INSERT INTO rooms(id,room_number,room_type_id,status) VALUES($1::text,$1::text,$2,'available')",
        [id, f.type],
      );
    }
    for (let i = 0; i < active; i++) {
      const id = randomUUID();
      f.otherRooms.push(id);
      await pool!.query(
        "INSERT INTO rooms(id,room_number,room_type_id,status) VALUES($1::text,$1::text,$2,'available')",
        [id, f.otherType],
      );
    }
    if (blocks) {
      await pool!.query(
        "INSERT INTO group_room_blocks(id,group_id,room_type_id,quantity,agreed_rate) VALUES($1,$2,$3,$4,50),($5,$2,$6,$7,50)",
        [
          f.block,
          f.group,
          f.type,
          cancelled,
          f.otherBlock,
          f.otherType,
          active,
        ],
      );
    }
    const grid = JSON.stringify(
      calendarNights("2031-03-10", "2031-03-12").map((date) => ({
        date,
        rateCents: 5000,
        discountCents: 0,
      })),
    );
    for (const [kind, count] of [
      ["res", cancelled],
      ["active", active],
    ] as const)
      for (let i = 0; i < count; i++) {
        const id = randomUUID();
        f[kind].push(id);
        await pool!.query(
          `INSERT INTO reservations(id,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,nights,base_rate_per_night,final_rate_per_night,total_room_amount,status,pricing_scheme,pricing_revision,nightly_pricing,created_at)
    VALUES($1::text,$1::text,$2,$3,$4,'2031-03-10','2031-03-12',2,50,50,100,$5,'nightly_v1',0,$6,now())`,
          [
            id,
            f.guest,
            kind === "res" ? f.type : f.otherType,
            kind === "res" ? f.rooms[i] : f.otherRooms[i],
            kind === "res" ? "cancelled" : "confirmed",
            grid,
          ],
        );
        await pool!.query(
          "INSERT INTO group_reservation_links(group_id,reservation_id,block_id) VALUES($1,$2,$3)",
          [
            f.group,
            id,
            blocks ? (kind === "res" ? f.block : f.otherBlock) : null,
          ],
        );
      }
    f.rows = async () =>
      (
        await pool!.query(
          "SELECT * FROM reservations WHERE id=ANY($1) ORDER BY id",
          [[...f.res, ...f.active]],
        )
      ).rows;
    f.blocks = async () =>
      (
        await pool!.query(
          "SELECT * FROM group_room_blocks WHERE group_id=$1 ORDER BY id",
          [f.group],
        )
      ).rows;
    f.preview = async (rooms = {}) =>
      request(`/api/groups/${f.group}/restore-preview`, "POST", {
        reservationIds: f.res,
        roomReassignments: rooms,
      });
    f.restore = async (preview: any, rooms?: any) =>
      request(`/api/groups/${f.group}/restore-reservations`, "POST", {
        reservationIds: f.res,
        roomReassignments:
          rooms ||
          Object.fromEntries(preview.rows.map((r: any) => [r.id, r.roomId])),
        fingerprint: preview.fingerprint,
        reason: "Accidental block deletion",
        confirmed: true,
      });
    await action(f);
  } finally {
    const ids = [...f.res, ...f.active];
    await pool!.query(
      "DELETE FROM group_assignment_releases WHERE group_id=$1",
      [f.group],
    );
    await pool!.query(
      "DELETE FROM audit_logs WHERE entity_id=$1 OR entity_id=ANY($2)",
      [f.group, ids],
    );
    await pool!.query(
      "DELETE FROM reservation_changelog WHERE reservation_id=ANY($1)",
      [ids],
    );
    await pool!.query(
      "DELETE FROM cancelled_reservation_logs WHERE reservation_id=ANY($1)",
      [ids],
    );
    await pool!.query("DELETE FROM payments WHERE reservation_id=ANY($1)", [
      ids,
    ]);
    await pool!.query("DELETE FROM group_payments WHERE group_id=$1", [
      f.group,
    ]);
    await pool!.query("DELETE FROM group_charges WHERE group_id=$1", [f.group]);
    await pool!.query(
      "DELETE FROM folio_movements WHERE folio_id IN(SELECT id FROM folios WHERE entity_type='group' AND entity_id=$1)",
      [f.group],
    );
    await pool!.query(
      "DELETE FROM folios WHERE entity_type='group' AND entity_id=$1",
      [f.group],
    );
    await pool!.query(
      "DELETE FROM sales_invoices WHERE reserva_id=ANY($1) OR group_id=$2",
      [ids, f.group],
    );
    await pool!.query("DELETE FROM charges WHERE reservation_id=ANY($1)", [
      ids,
    ]);
    await pool!.query(
      "DELETE FROM billing_operations WHERE owner_id=$1 OR owner_id=ANY($2)",
      [f.group, ids],
    );
    await pool!.query("DELETE FROM maintenance_blocks WHERE room_id=ANY($1)", [
      [...f.rooms, ...f.otherRooms],
    ]);
    await pool!.query("DELETE FROM group_reservation_links WHERE group_id=$1", [
      f.group,
    ]);
    await pool!.query("DELETE FROM group_room_blocks WHERE group_id=$1", [
      f.group,
    ]);
    await pool!.query("DELETE FROM reservations WHERE room_type_id=ANY($1)", [
      [f.type, f.otherType],
    ]);
    await pool!.query("DELETE FROM groups WHERE id=$1", [f.group]);
    await pool!.query("DELETE FROM rooms WHERE room_type_id=ANY($1)", [
      [f.type, f.otherType],
    ]);
    await pool!.query("DELETE FROM guests WHERE id=ANY($1)", [
      [f.guest, f.otherGuest],
    ]);
    await pool!.query("DELETE FROM room_types WHERE id=ANY($1)", [
      [f.type, f.otherType],
    ]);
  }
}
async function request(path: string, method = "GET", body?: any) {
  const r = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}
suite("Reviewed group block cancellation and restoration", () => {
  beforeAll(async () => {
    await (await import("../permissions")).loadRolePermissionsCache();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = {
        id: "synthetic-operator",
        username: "Synthetic reception",
        role,
      } as any;
      req.isAuthenticated = (() => authenticated) as any;
      next();
    });
    (
      await import("../routes/group-block-lifecycle")
    ).registerGroupBlockLifecycleRoutes(app);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  }, 30000);
  afterAll(async () => {
    if (server)
      await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool?.end();
  });
  it("restores four legacy cancellations, reconstructs both missing blocks and preserves every original contract and active reservation", async () =>
    fixture(
      async (f) => {
        const before = await f.rows(),
          preview = await f.preview();
        expect(preview.status, JSON.stringify(preview.body)).toBe(200);
        expect(preview.body).toMatchObject({
          canRestore: true,
          recoveredActiveSlots: 2,
        });
        expect(preview.body.blocks.map((b: any) => b.quantity).sort()).toEqual([
          2, 4,
        ]);
        expect(await f.rows()).toEqual(before);
        expect((await f.restore(preview.body)).status).toBe(200);
        const after = await f.rows();
        for (const row of before) {
          const saved = after.find((r: any) => r.id === row.id);
          expect(saved.status).toBe("confirmed");
          if (f.active.includes(row.id)) expect(saved).toEqual(row);
          else
            expect({
              ...saved,
              status: row.status,
              last_modified_by: row.last_modified_by,
            }).toEqual(row);
        }
        expect((await f.blocks()).map((b: any) => b.quantity).sort()).toEqual([
          2, 4,
        ]);
        expect(
          (
            await pool!.query(
              "SELECT block_id FROM group_reservation_links WHERE group_id=$1",
              [f.group],
            )
          ).rows.every((r) => r.block_id),
        ).toBe(true);
        expect((await f.restore(preview.body)).status).toBe(409);
        expect(await f.rows()).toEqual(after);
        expect((await f.blocks()).map((b: any) => b.quantity).sort()).toEqual([
          2, 4,
        ]);
      },
      { cancelled: 4, active: 2, blocks: false },
    ));
  it("reuses existing group capacity without creating an extra block or doubling its quantity", async () =>
    fixture(async (f) => {
      const p = await f.preview();
      expect(p.body.canRestore).toBe(true);
      expect((await f.restore(p.body)).status).toBe(200);
      expect(
        (await f.blocks()).find((b: any) => b.id === f.block).quantity,
      ).toBe(2);
      expect(await f.blocks()).toHaveLength(2);
    }));
  it("restores a cancelled named guest without replacing its guest record or original contract", async () =>
    fixture(async (f) => {
      await pool!.query("UPDATE reservations SET guest_id=$2 WHERE id=$1", [
        f.res[0],
        f.otherGuest,
      ]);
      const before = (await f.rows()).find((r: any) => r.id === f.res[0]),
        p = await f.preview();
      expect(p.body.canRestore).toBe(true);
      expect((await f.restore(p.body)).status).toBe(200);
      const after = (await f.rows()).find((r: any) => r.id === f.res[0]);
      expect({
        ...after,
        status: before.status,
        last_modified_by: before.last_modified_by,
      }).toEqual(before);
    }));
  it("requires an explicit alternative if the old room is occupied and preserves dates and prices on the move", async () =>
    fixture(async (f) => {
      const other = randomUUID();
      await pool!.query(
        "INSERT INTO reservations SELECT (jsonb_populate_record(NULL::reservations,to_jsonb(r)||jsonb_build_object('id',$2::text,'reservation_code',$2::text,'status','confirmed'))).* FROM reservations r WHERE id=$1",
        [f.res[0], other],
      );
      const p = await f.preview();
      expect(p.body.canRestore).toBe(false);
      expect(p.body.rows.find((r: any) => r.id === f.res[0]).roomId).toBeNull();
      const rooms = { [f.res[0]]: f.rooms[2] };
      const reviewed = await f.preview(rooms);
      expect(reviewed.body.canRestore).toBe(true);
      expect((await f.restore(reviewed.body, rooms)).status).toBe(200);
      expect(
        (await f.rows()).find((r: any) => r.id === f.res[0]),
      ).toMatchObject({
        room_id: f.rooms[2],
        nights: 2,
        total_room_amount: "100.00",
      });
    }));
  it("does not assign two recovered reservations to the same room", async () =>
    fixture(async (f) => {
      const p = await f.preview(
        Object.fromEntries(f.res.map((id: string) => [id, f.rooms[0]])),
      );
      expect(p.body.canRestore).toBe(false);
      expect(p.body.blockers.join(" ")).toMatch(/misma habitación/);
    }));
  it.each(["price", "capacity"])(
    "rejects a preview invalidated by %s without restoring anything",
    async (kind) =>
      fixture(async (f) => {
        const p = await f.preview();
        if (kind === "price")
          await pool!.query(
            "UPDATE reservations SET pricing_revision=1 WHERE id=$1",
            [f.res[0]],
          );
        else
          await pool!.query(
            "UPDATE group_room_blocks SET quantity=quantity+1 WHERE id=$1",
            [f.block],
          );
        const before = await f.rows();
        const result = await f.restore(p.body);
        expect(result.status).toBe(409);
        expect(result.body.code).toBe("GROUP_BLOCK_PREVIEW_STALE");
        expect(await f.rows()).toEqual(before);
      }),
  );
  it.each(["payment", "invoice", "pending", "group-charge", "group-folio"])(
    "protects %s activity from automatic recovery",
    async (kind) =>
      fixture(async (f) => {
        if (kind === "payment")
          await pool!.query(
            "INSERT INTO payments(reservation_id,amount,method,date) VALUES($1,10,'efectivo','2031-03-01')",
            [f.res[0]],
          );
        if (kind === "invoice")
          await pool!.query(
            "INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_total,monto_neto,estado,modo_ficticio,group_id) VALUES('FB',99878,nextval('group_payments_receipt_number_seq'),'2031-03-01','Synthetic','Consumidor Final',100,100,'emitida',true,$1)",
            [f.group],
          );
        if (kind === "pending")
          await pool!.query(
            "INSERT INTO billing_operations(operation_id,owner_type,owner_id,payload_hash,request_snapshot,fiscal_identity,stage) VALUES($1,'group',$2,'synthetic','{}','{}','prepared')",
            [randomUUID(), f.group],
          );
        if (kind === "group-charge")
          await pool!.query(
            "INSERT INTO group_charges(group_id,description,amount,date) VALUES($1,'Synthetic',10,'2031-03-01')",
            [f.group],
          );
        if (kind === "group-folio") {
          const folio = (
            await pool!.query(
              "INSERT INTO folios(codigo,entity_type,entity_id) VALUES($1::text,'group',$1::text) RETURNING id",
              [f.group],
            )
          ).rows[0];
          await pool!.query(
            "INSERT INTO folio_movements(folio_id,type,amount,description) VALUES($1,'cargo',10,'Synthetic')",
            [folio.id],
          );
        }
        const p = await f.preview();
        expect(p.body.canRestore).toBe(false);
        expect(p.body.blockers.join(" ")).toMatch(/financiera/);
      }),
  );
  it("does not resurrect an assignment whose replacement slot already exists", async () =>
    fixture(async (f) => {
      await pool!.query(
        "INSERT INTO group_assignment_releases(operation_id,fingerprint,group_id,reservation_id,replacement_id,result) VALUES($1,'synthetic',$2,$3,$4,'{}')",
        [randomUUID(), f.group, f.res[0], f.active[0]],
      );
      expect((await f.preview()).body.blockers.join(" ")).toMatch(/reemplazo/);
    }));
  it("rejects generic reactivation of a group cancellation", async () =>
    fixture(async (f) => {
      await expect(
        storage.updateReservation(f.res[0], { status: "confirmed" }),
      ).rejects.toMatchObject({
        statusCode: 409,
        response: { code: "GROUP_RESTORE_REVIEW_REQUIRED" },
      });
      expect(
        (await f.rows()).filter((r: any) => r.status === "cancelled"),
      ).toHaveLength(2);
    }));
  it("blocks maintenance introduced after the preview without partial recovery", async () =>
    fixture(async (f) => {
      const p = await f.preview();
      await pool!.query(
        "INSERT INTO maintenance_blocks(room_id,block_from,block_to,blocked_by) VALUES($1,'2031-03-10','2031-03-11','Synthetic')",
        [f.rooms[0]],
      );
      expect((await f.restore(p.body)).status).toBe(409);
      expect(
        (await f.rows()).filter((r: any) => r.status === "cancelled"),
      ).toHaveLength(2);
    }));
  it("requires authentication and group permission", async () =>
    fixture(async (f) => {
      authenticated = false;
      try {
        expect((await f.preview()).status).toBe(401);
      } finally {
        authenticated = true;
      }
      role = "mozo";
      try {
        expect((await f.preview()).status).toBe(403);
      } finally {
        role = "admin";
      }
    }));
  it("rejects stale concurrent recoveries without duplicate blocks or histories", async () =>
    fixture(async (f) => {
      const p = await f.preview();
      const results = await Promise.all([f.restore(p.body), f.restore(p.body)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect((await f.blocks()).map((b: any) => b.quantity).sort()).toEqual([
        1, 2,
      ]);
      expect(
        (
          await pool!.query(
            "SELECT id FROM reservation_changelog WHERE reservation_id=ANY($1) AND tipo='restauracion'",
            [f.res],
          )
        ).rowCount,
      ).toBe(2);
    }));
  it("rolls back restored reservations, blocks and history if the final audit fails", async () =>
    fixture(
      async (f) => {
        const p = await f.preview(),
          before = await f.rows(),
          blocks = await f.blocks(),
          fn = "restore_audit_" + randomUUID().replaceAll("-", "");
        await pool!.query(
          `CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.entity_id='${f.group}' THEN RAISE EXCEPTION 'synthetic audit failure'; END IF; RETURN NEW; END $$`,
        );
        await pool!.query(
          `CREATE TRIGGER ${fn} BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION ${fn}()`,
        );
        try {
          expect((await f.restore(p.body)).status).toBe(500);
          expect(await f.rows()).toEqual(before);
          expect(await f.blocks()).toEqual(blocks);
          expect(
            (
              await pool!.query(
                "SELECT id FROM reservation_changelog WHERE reservation_id=ANY($1)",
                [f.res],
              )
            ).rowCount,
          ).toBe(0);
        } finally {
          await pool!.query(`DROP TRIGGER ${fn} ON audit_logs`);
          await pool!.query(`DROP FUNCTION ${fn}()`);
        }
      },
      { blocks: false },
    ));
  it("rejects an old unreviewed X without cancelling any assigned slot", async () =>
    fixture(async (f) => {
      await pool!.query(
        "UPDATE reservations SET status='confirmed' WHERE id=ANY($1)",
        [f.res],
      );
      const before = await f.rows();
      const result = await request(`/api/group-blocks/${f.block}`, "DELETE");
      expect(result.status).toBe(409);
      expect(result.body.code).toBe("GROUP_BLOCK_DELETE_REVIEW_REQUIRED");
      expect(await f.rows()).toEqual(before);
      expect(await f.blocks()).toHaveLength(2);
    }));
  it("records reviewed block cancellation in Anuladas and preserves unrelated reservations", async () =>
    fixture(async (f) => {
      await pool!.query(
        "UPDATE reservations SET status='confirmed' WHERE id=ANY($1)",
        [f.res],
      );
      const activeBefore = (await f.rows()).filter((r: any) =>
        f.active.includes(r.id),
      );
      const p = await request(`/api/group-blocks/${f.block}/delete-preview`);
      expect(p.body.reservations).toHaveLength(2);
      const result = await request(`/api/group-blocks/${f.block}`, "DELETE", {
        fingerprint: p.body.fingerprint,
        reason: "Explicit block cancellation",
        confirmed: true,
      });
      expect(result.status).toBe(204);
      expect(
        (await f.rows()).filter((r: any) => f.active.includes(r.id)),
      ).toEqual(activeBefore);
      expect(
        (
          await pool!.query(
            "SELECT id FROM cancelled_reservation_logs WHERE reservation_id=ANY($1)",
            [f.res],
          )
        ).rowCount,
      ).toBe(2);
      expect((await f.preview()).body.canRestore).toBe(true);
    }));
  it("releases one unused slot while keeping real reservations, another category and all money", async () =>
    fixture(async (f) => {
      await pool!.query(
        "UPDATE reservations SET status='confirmed',guest_id=$2 WHERE id=ANY($1)",
        [f.res, f.otherGuest],
      );
      await pool!.query("UPDATE group_room_blocks SET quantity=3 WHERE id=$1", [
        f.block,
      ]);
      await pool!.query(
        "INSERT INTO group_payments(group_id,amount,method,date) VALUES($1,10,'efectivo','2031-03-01')",
        [f.group],
      );
      const before = await f.rows();
      const payments = (
        await pool!.query("SELECT * FROM group_payments WHERE group_id=$1", [
          f.group,
        ])
      ).rows;
      const preview = await request(
        `/api/group-blocks/${f.block}/release-slot-preview`,
      );
      expect(preview.body).toMatchObject({
        canRelease: true,
        beforeQuantity: 3,
        afterQuantity: 2,
        linkedReservations: 2,
      });
      const body = {
        fingerprint: preview.body.fingerprint,
        reason: "Release unused capacity",
        confirmed: true,
      };
      const results = await Promise.all([
        request(`/api/group-blocks/${f.block}/release-slot`, "POST", body),
        request(`/api/group-blocks/${f.block}/release-slot`, "POST", body),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(await f.rows()).toEqual(before);
      expect(
        (await f.blocks()).find((b: any) => b.id === f.block).quantity,
      ).toBe(2);
      expect(
        (
          await pool!.query("SELECT * FROM group_payments WHERE group_id=$1", [
            f.group,
          ])
        ).rows,
      ).toEqual(payments);
      expect(
        (
          await pool!.query(
            "SELECT id FROM cancelled_reservation_logs WHERE reservation_id=ANY($1)",
            [f.res],
          )
        ).rowCount,
      ).toBe(0);
    }));
  it("removes the last empty quota while retaining historical reservations and unrelated blocks", async () =>
    fixture(async (f) => {
      await pool!.query("UPDATE group_room_blocks SET quantity=1 WHERE id=$1", [
        f.block,
      ]);
      const before = await f.rows();
      const p = await request(
        `/api/group-blocks/${f.block}/release-slot-preview`,
      );
      expect(p.body).toMatchObject({
        canRelease: true,
        afterQuantity: 0,
        linkedReservations: 0,
      });
      const body = {
        fingerprint: p.body.fingerprint,
        reason: "Release last unused quota",
        confirmed: true,
      };
      expect(
        (
          await request(
            `/api/group-blocks/${f.block}/release-slot`,
            "POST",
            body,
          )
        ).status,
      ).toBe(200);
      expect(await f.rows()).toEqual(before);
      expect((await f.blocks()).map((b: any) => b.id)).toEqual([f.otherBlock]);
      expect(
        (
          await pool!.query(
            "SELECT block_id FROM group_reservation_links WHERE reservation_id=ANY($1)",
            [f.res],
          )
        ).rows.every((r: any) => r.block_id === null),
      ).toBe(true);
      expect(
        (
          await request(
            `/api/group-blocks/${f.block}/release-slot`,
            "POST",
            body,
          )
        ).status,
      ).toBe(404);
    }));
  it("blocks unused quota release when a same-category assignment no longer fits its block", async () =>
    fixture(async (f) => {
      await pool!.query(
        "UPDATE reservations SET status='confirmed',check_out_date='2031-03-13' WHERE id=$1",
        [f.res[0]],
      );
      const before = await f.rows();
      const p = await request(
        `/api/group-blocks/${f.block}/release-slot-preview`,
      );
      expect(p.body.canRelease).toBe(false);
      expect(p.body.blockers.join(" ")).toMatch(/categoría por ubicar/);
      expect(
        (
          await request(`/api/group-blocks/${f.block}/release-slot`, "POST", {
            fingerprint: p.body.fingerprint,
            reason: "Must preserve unclear assignment",
            confirmed: true,
          })
        ).status,
      ).toBe(409);
      expect(await f.rows()).toEqual(before);
    }));
  it("does not release a pending reservation or an occupied slot", async () =>
    fixture(async (f) => {
      await pool!.query(
        "UPDATE reservations SET status='confirmed' WHERE id=ANY($1)",
        [f.res],
      );
      expect(
        (await request(`/api/group-blocks/${f.block}/release-slot-preview`))
          .body.canRelease,
      ).toBe(false);
      await pool!.query(
        "UPDATE rooms SET is_virtual=true WHERE id=(SELECT room_id FROM reservations WHERE id=$1)",
        [f.res[0]],
      );
      const p = await request(
        `/api/group-blocks/${f.block}/release-slot-preview`,
      );
      expect(p.body.canRelease).toBe(false);
      const before = await f.rows();
      expect(
        (
          await request(`/api/group-blocks/${f.block}/release-slot`, "POST", {
            fingerprint: p.body.fingerprint,
            reason: "Must not cancel anyone",
            confirmed: true,
          })
        ).status,
      ).toBe(409);
      expect(await f.rows()).toEqual(before);
    }));
  it("rolls back a quota change if its audit fails", async () =>
    fixture(async (f) => {
      await pool!.query(
        "UPDATE reservations SET status='confirmed' WHERE id=ANY($1)",
        [f.res],
      );
      await pool!.query("UPDATE group_room_blocks SET quantity=3 WHERE id=$1", [
        f.block,
      ]);
      const p = await request(
        `/api/group-blocks/${f.block}/release-slot-preview`,
      );
      await pool!.query(
        "CREATE FUNCTION test_slot_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.description='Cupo sin reserva liberado del bloque' THEN RAISE EXCEPTION 'Synthetic audit failure'; END IF; RETURN NEW; END $$",
      );
      await pool!.query(
        "CREATE TRIGGER test_slot_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION test_slot_audit_failure()",
      );
      try {
        expect(
          (
            await request(`/api/group-blocks/${f.block}/release-slot`, "POST", {
              fingerprint: p.body.fingerprint,
              reason: "Must rollback together",
              confirmed: true,
            })
          ).status,
        ).toBe(500);
        expect(
          (await f.blocks()).find((b: any) => b.id === f.block).quantity,
        ).toBe(3);
      } finally {
        await pool!.query("DROP TRIGGER test_slot_audit ON audit_logs");
        await pool!.query("DROP FUNCTION test_slot_audit_failure()");
      }
    }));
  it("requires authentication, group permission and explicit confirmation for quota release", async () =>
    fixture(async (f) => {
      authenticated = false;
      try {
        expect(
          (await request(`/api/group-blocks/${f.block}/release-slot-preview`))
            .status,
        ).toBe(401);
      } finally {
        authenticated = true;
      }
      role = "mozo";
      try {
        expect(
          (await request(`/api/group-blocks/${f.block}/release-slot-preview`))
            .status,
        ).toBe(403);
      } finally {
        role = "admin";
      }
      expect(
        (await request(`/api/group-blocks/${f.block}/release-slot`, "POST", {}))
          .status,
      ).toBe(400);
    }));
  it("releases spare capacity despite an unrelated category needing its own block", async () =>
    fixture(async (f) => {
      await pool!.query(
        "UPDATE reservations SET status='confirmed' WHERE id=ANY($1)",
        [f.res],
      );
      await pool!.query("UPDATE group_room_blocks SET quantity=3 WHERE id=$1", [
        f.block,
      ]);
      await pool!.query(
        "UPDATE group_reservation_links SET block_id=NULL WHERE reservation_id=ANY($1)",
        [f.active],
      );
      await pool!.query("DELETE FROM group_room_blocks WHERE id=$1", [
        f.otherBlock,
      ]);
      const p = await request(
        `/api/group-blocks/${f.block}/release-slot-preview`,
      );
      expect(p.body.canRelease).toBe(true);
      const before = await f.rows();
      expect(
        (
          await request(`/api/group-blocks/${f.block}/release-slot`, "POST", {
            fingerprint: p.body.fingerprint,
            reason: "Unused slot in other category",
            confirmed: true,
          })
        ).status,
      ).toBe(200);
      expect(await f.rows()).toEqual(before);
    }));
  it("planning respects each block identity when two blocks share a category", async () =>
    fixture(async (f) => {
      await pool!.query(
        "UPDATE reservations SET status='confirmed' WHERE id=ANY($1)",
        [f.res],
      );
      await pool!.query("UPDATE group_room_blocks SET quantity=3 WHERE id=$1", [
        f.block,
      ]);
      const second = randomUUID();
      try {
        await pool!.query(
          "INSERT INTO group_room_blocks(id,group_id,room_type_id,quantity) VALUES($1,$2,$3,1)",
          [second, f.group, f.type],
        );
        await pool!.query(
          "UPDATE group_reservation_links SET block_id=$1 WHERE reservation_id=ANY($2)",
          [f.block, f.res],
        );
        const data = await storage.getPlanningData("2031-03-10", "2031-03-12");
        const blocks = data.unassignedGroupBlocks!.filter(
          (b) => b.groupId === f.group,
        );
        expect(blocks.find((b) => b.blockId === f.block)).toMatchObject({
          assigned: 2,
          quantity: 3,
        });
        expect(blocks.find((b) => b.blockId === second)).toMatchObject({
          assigned: 0,
          quantity: 1,
        });
      } finally {
        await pool!.query("DELETE FROM group_room_blocks WHERE id=$1", [
          second,
        ]);
      }
    }));
  it("rejects deleting a block with a real passenger", async () =>
    fixture(async (f) => {
      await pool!.query(
        "UPDATE reservations SET status='confirmed',guest_id=$2 WHERE id=$1",
        [f.res[0], f.otherGuest],
      );
      expect(
        (await request(`/api/group-blocks/${f.block}/delete-preview`)).body
          .canDelete,
      ).toBe(false);
    }));
  it.each(["payment", "invoice"])(
    "protects %s activity during block deletion without changing any reservation",
    async (kind) =>
      fixture(async (f) => {
        await pool!.query(
          "UPDATE reservations SET status='confirmed' WHERE id=ANY($1)",
          [f.res],
        );
        if (kind === "payment")
          await pool!.query(
            "INSERT INTO group_payments(group_id,amount,method,date) VALUES($1,10,'efectivo','2031-03-01')",
            [f.group],
          );
        else
          await pool!.query(
            "INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_total,monto_neto,estado,modo_ficticio,group_id) VALUES('FB',99878,nextval('group_payments_receipt_number_seq'),'2031-03-01','Synthetic','Consumidor Final',100,100,'emitida',true,$1)",
            [f.group],
          );
        const before = await f.rows();
        const p = await request(`/api/group-blocks/${f.block}/delete-preview`);
        expect(p.body.canDelete).toBe(false);
        expect(p.body.blockers.join(" ")).toMatch(/financiera/);
        expect(
          (
            await request(`/api/group-blocks/${f.block}`, "DELETE", {
              fingerprint: p.body.fingerprint,
              reason: "Explicit block cancellation",
              confirmed: true,
            })
          ).status,
        ).toBe(409);
        expect(await f.rows()).toEqual(before);
        expect(await f.blocks()).toHaveLength(2);
      }),
  );
  it("preserves an unrelated active room and its payment when recovering a cancelled block", async () =>
    fixture(async (f) => {
      const payment = (
        await pool!.query(
          "INSERT INTO payments(reservation_id,amount,method,date) VALUES($1,10,'tarjeta_credito','2031-03-01') RETURNING *",
          [f.active[0]],
        )
      ).rows[0];
      const before = (await f.rows()).find((r: any) => r.id === f.active[0]),
        p = await f.preview();
      expect(p.body.canRestore).toBe(true);
      expect((await f.restore(p.body)).status).toBe(200);
      expect((await f.rows()).find((r: any) => r.id === f.active[0])).toEqual(
        before,
      );
      expect(
        (await pool!.query("SELECT * FROM payments WHERE id=$1", [payment.id]))
          .rows[0],
      ).toEqual(payment);
    }));
  it("blocks deletion if an upgraded active assignment has lost its block identity", async () =>
    fixture(async (f) => {
      await pool!.query(
        "UPDATE reservations SET status='confirmed' WHERE id=ANY($1)",
        [f.res],
      );
      await pool!.query(
        "UPDATE group_reservation_links SET block_id=NULL WHERE reservation_id=$1",
        [f.active[0]],
      );
      await pool!.query("DELETE FROM group_room_blocks WHERE id=$1", [
        f.otherBlock,
      ]);
      const p = await request(`/api/group-blocks/${f.block}/delete-preview`);
      expect(p.body.canDelete).toBe(false);
      expect(p.body.blockers.join(" ")).toMatch(/sin bloque/);
    }));
  it("rejects ambiguous legacy block identities without choosing a block by array order", async () =>
    fixture(async (f) => {
      await pool!.query(
        "INSERT INTO group_room_blocks(group_id,room_type_id,quantity,agreed_rate) VALUES($1,$2,2,50)",
        [f.group, f.type],
      );
      await pool!.query(
        "UPDATE group_reservation_links SET block_id=NULL WHERE reservation_id=ANY($1)",
        [f.res],
      );
      const p = await f.preview();
      expect(p.body.canRestore).toBe(false);
      expect(p.body.blockers.join(" ")).toMatch(/ambiguas/);
    }));
  it("rejects a selected reservation from another group and extra room overrides", async () =>
    fixture(async (f) => {
      expect(
        (
          await request(`/api/groups/${f.group}/restore-preview`, "POST", {
            reservationIds: [randomUUID()],
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await request(`/api/groups/${f.group}/restore-preview`, "POST", {
            reservationIds: f.res,
            roomReassignments: { foreign: f.rooms[0] },
          })
        ).status,
      ).toBe(409);
    }));
  it.each(["past", "closed"])("does not reactivate %s stays", async (kind) =>
    fixture(async (f) => {
      if (kind === "past")
        await pool!.query(
          "UPDATE reservations SET check_in_date='2020-03-10',check_out_date='2020-03-12' WHERE id=ANY($1)",
          [f.res],
        );
      else
        await pool!.query("UPDATE groups SET status='finished' WHERE id=$1", [
          f.group,
        ]);
      expect((await f.preview()).body.canRestore).toBe(false);
      expect(
        (await f.rows()).filter((r: any) => r.status === "cancelled"),
      ).toHaveLength(2);
    }),
  );
  it("rejects stale deletion proof without cancelling any reservation", async () =>
    fixture(async (f) => {
      await pool!.query(
        "UPDATE reservations SET status='confirmed' WHERE id=ANY($1)",
        [f.res],
      );
      const p = await request(`/api/group-blocks/${f.block}/delete-preview`);
      await pool!.query(
        "UPDATE reservations SET pricing_revision=1 WHERE id=$1",
        [f.res[0]],
      );
      const before = await f.rows();
      const response = await request(`/api/group-blocks/${f.block}`, "DELETE", {
        fingerprint: p.body.fingerprint,
        reason: "Explicit block cancellation",
        confirmed: true,
      });
      expect(response.status).toBe(409);
      expect(response.body.code).toBe("GROUP_BLOCK_PREVIEW_STALE");
      expect(await f.rows()).toEqual(before);
    }));
  it("detects unassigned quotas of another group before offering restoration, without preview writes", async () =>
    fixture(
      async (f) => {
        const otherGroup = randomUUID();
        try {
          await pool!.query(
            "INSERT INTO groups(id,group_code,name,status,check_in_date,check_out_date,created_at) VALUES($1::text,$1::text,'Other quota','confirmed','2031-03-10','2031-03-12',now())",
            [otherGroup],
          );
          await pool!.query(
            "INSERT INTO group_room_blocks(group_id,room_type_id,quantity,agreed_rate) VALUES($1,$2,3,50)",
            [otherGroup, f.type],
          );
          const before = await f.rows(),
            p = await f.preview();
          expect(p.body.canRestore).toBe(false);
          expect(p.body.blockers.join(" ")).toMatch(/cupos comprometidos/);
          expect(await f.rows()).toEqual(before);
          expect(await f.blocks()).toHaveLength(0);
          expect((await f.restore(p.body)).status).toBe(409);
          expect(await f.rows()).toEqual(before);
          expect(await f.blocks()).toHaveLength(0);
        } finally {
          await pool!.query("DELETE FROM group_room_blocks WHERE group_id=$1", [
            otherGroup,
          ]);
          await pool!.query("DELETE FROM groups WHERE id=$1", [otherGroup]);
        }
      },
      { blocks: false },
    ));
  it("rolls back deletion, cancellation logs and block links when its audit fails", async () =>
    fixture(async (f) => {
      await pool!.query(
        "UPDATE reservations SET status='confirmed' WHERE id=ANY($1)",
        [f.res],
      );
      const p = await request(`/api/group-blocks/${f.block}/delete-preview`),
        before = await f.rows(),
        blocks = await f.blocks(),
        fn = "delete_audit_" + randomUUID().replaceAll("-", "");
      await pool!.query(
        `CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.entity_id='${f.group}' THEN RAISE EXCEPTION 'synthetic audit failure'; END IF; RETURN NEW; END $$`,
      );
      await pool!.query(
        `CREATE TRIGGER ${fn} BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION ${fn}()`,
      );
      try {
        expect(
          (
            await request(`/api/group-blocks/${f.block}`, "DELETE", {
              fingerprint: p.body.fingerprint,
              reason: "Explicit block cancellation",
              confirmed: true,
            })
          ).status,
        ).toBe(500);
        expect(await f.rows()).toEqual(before);
        expect(await f.blocks()).toEqual(blocks);
        expect(
          (
            await pool!.query(
              "SELECT id FROM cancelled_reservation_logs WHERE reservation_id=ANY($1)",
              [f.res],
            )
          ).rowCount,
        ).toBe(0);
      } finally {
        await pool!.query(`DROP TRIGGER ${fn} ON audit_logs`);
        await pool!.query(`DROP FUNCTION ${fn}()`);
      }
    }));
});
