import { randomUUID } from "node:crypto";
import express from "express";
import type { Server } from "node:http";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { chargeUnits } from "@shared/chargeUnits";
const enabled =
  !!process.env.DATABASE_URL &&
  process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true";
let pool: typeof import("../db").pool, server: Server, base: string;
const prefix = "selected-xfer-" + randomUUID(),
  ids: string[] = [],
  actor = prefix + "-actor";
let guest: string, type: string;
const roomFrom = prefix + "-room-a",
  roomTo = prefix + "-room-b";
const sourceId = (parent: string, unit: number) =>
  `charge-unit:${parent}:${unit}`;
async function request(from: string, body: any, role = "reception") {
  const r = await fetch(
    base + `/api/reservations/${from}/transfer-selected-charges`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-role": role },
      body: JSON.stringify(body),
    },
  );
  return { status: r.status, body: await r.json() };
}
async function fixture(
  options: { recurring?: boolean; hospitality?: boolean } = {},
) {
  const from = prefix + "-" + randomUUID(),
    to = prefix + "-" + randomUUID(),
    charge = randomUUID();
  ids.push(from, to);
  await pool.query(
    "INSERT INTO reservations(id,reservation_code,guest_id,room_type_id,room_id,check_in_date,check_out_date,status,total_room_amount,final_rate_per_night,nights,created_at) VALUES($1::text,$1::text,$3,$4,$5,'2026-12-11','2026-12-13','checked_in',242200,121100,2,now()),($2::text,$2::text,$3,$4,$6,'2026-12-11','2026-12-13','checked_in',10000,5000,2,now())",
    [from, to, guest, type, roomFrom, roomTo],
  );
  await pool.query(
    "INSERT INTO charges(id,reservation_id,description,amount,date,category,status,is_recurring,unit_amount,hospitality_units) VALUES($1,$2,'Cochera (x2)',15000,'2026-12-11','otros','active',$3,$4,$5)",
    [
      charge,
      from,
      !!options.recurring,
      options.recurring ? "7500.00" : null,
      options.hospitality ? 2 : null,
    ],
  );
  const f = randomUUID(),
    t = randomUUID();
  await pool.query(
    "INSERT INTO folios(id,codigo,entity_type,entity_id,status,total_charges,total_payments,balance) VALUES($1::text,$1::text,'reservation',$3,'open',257200,242200,15000),($2::text,$2::text,'reservation',$4,'open',10000,0,10000)",
    [f, t, from, to],
  );
  await pool.query(
    "INSERT INTO folio_movements(id,folio_id,type,amount,description,source_type,source_id) VALUES($1,$4,'charge',242200,'Alojamiento','room',$6),($2,$4,'payment',242200,'Cobro histórico','payment',$6),($3,$4,'charge',15000,'Cochera (x2)','charge',$7),($8,$5,'charge',10000,'Alojamiento destino','room',$9)",
    [
      randomUUID(),
      randomUUID(),
      randomUUID(),
      f,
      t,
      from,
      charge,
      randomUUID(),
      to,
    ],
  );
  await pool.query(
    "INSERT INTO payments(id,reservation_id,amount,method,date,status) VALUES($1,$2,242200,'transferencia','2026-12-11','active')",
    [randomUUID(), from],
  );
  await pool.query(
    "INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,reserva_id,estado,monto_total,source_charge_ids,source_charge_amounts) VALUES('FA',9901,nextval('sales_invoices_id_seq'),'2026-12-11','Cliente sintético','Consumidor Final',242200,$1,'emitida',242200,$2::jsonb,$3::jsonb)",
    [
      from,
      JSON.stringify(["accommodation"]),
      JSON.stringify({ accommodation: 242200 }),
    ],
  );
  const body = {
    requestId: randomUUID(),
    targetReservationId: to,
    sources: [
      { id: sourceId(charge, 1), amountCents: 750000 },
      { id: sourceId(charge, 2), amountCents: 750000 },
    ],
    note: "Cochera a otra habitación",
  };
  return { from, to, charge, f, t, body };
}
async function snapshot(f: { from: string; to: string }) {
  const rows = await pool.query(
    "SELECT (SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM reservations r WHERE id=ANY($1)) stays,(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM payments p WHERE reservation_id=ANY($1)) payments,(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM sales_invoices s WHERE reserva_id=ANY($1)) invoices,(SELECT jsonb_agg(to_jsonb(m) ORDER BY id) FROM cash_movements m WHERE source_id=ANY($1)) cash",
    [[f.from, f.to]],
  );
  return rows.rows[0];
}
async function charges(id: string) {
  return (
    await pool.query(
      "SELECT * FROM charges WHERE reservation_id=$1 ORDER BY id",
      [id],
    )
  ).rows;
}
describe.skipIf(!enabled)(
  "Transferencia de extras seleccionados · PostgreSQL real",
  () => {
    beforeAll(async () => {
      const u = new URL(process.env.DATABASE_URL!);
      if (
        !["localhost", "127.0.0.1"].includes(u.hostname) ||
        !u.pathname.includes("test")
      )
        throw Error("Isolated local database required");
      ({ pool } = await import("../db"));
      await pool.query(
        "ALTER TABLE charges ADD COLUMN IF NOT EXISTS billing_transfers jsonb NOT NULL DEFAULT '[]'::jsonb",
      );
      guest = prefix + "-guest";
      type = prefix + "-type";
      await pool.query(
        "INSERT INTO guests(id,first_name,last_name) VALUES($1,'Transferencia','Sintética')",
        [guest],
      );
      await pool.query(
        "INSERT INTO room_types(id,code,name) VALUES($1,$2,'Categoría de prueba')",
        [type, randomUUID().slice(0, 8)],
      );
      await pool.query(
        "INSERT INTO rooms(id,room_number,room_type_id,status) VALUES($1::text,$1::text,$3,'occupied'),($2::text,$2::text,$3,'occupied')",
        [roomFrom, roomTo, type],
      );
      await pool.query(
        "INSERT INTO system_users(id,username,password,full_name,email,role,is_active,created_at) VALUES($1::text,$1::text,'synthetic','Recepción sintética','synthetic@example.invalid','reception','true',now())",
        [actor],
      );
      const app = express();
      app.use(express.json());
      app.use((req: any, _res, next) => {
        const role = req.get("x-role");
        req.user = role ? { id: actor, username: actor, role } : undefined;
        req.isAuthenticated = () => !!req.user;
        next();
      });
      (
        await import("../routes/selected-charge-transfer")
      ).registerSelectedChargeTransferRoutes(app);
      (await import("../billing/routes")).registerBillingRoutes(app);
      server = app.listen(0, "127.0.0.1");
      await new Promise<void>((resolve) => server.once("listening", resolve));
      base = "http://127.0.0.1:" + (server.address() as any).port;
    });
    afterAll(async () => {
      if (server)
        await new Promise<void>((resolve) => server.close(() => resolve()));
      if (!pool) return;
      await pool.query("DELETE FROM audit_logs WHERE entity_id=ANY($1)", [ids]);
      await pool.query(
        "DELETE FROM folio_movements WHERE folio_id IN(SELECT id FROM folios WHERE entity_id=ANY($1))",
        [ids],
      );
      await pool.query("DELETE FROM folios WHERE entity_id=ANY($1)", [ids]);
      await pool.query("DELETE FROM payments WHERE reservation_id=ANY($1)", [
        ids,
      ]);
      await pool.query("DELETE FROM sales_invoices WHERE reserva_id=ANY($1)", [
        ids,
      ]);
      await pool.query("DELETE FROM charges WHERE reservation_id=ANY($1)", [
        ids,
      ]);
      await pool.query("DELETE FROM reservations WHERE id=ANY($1)", [ids]);
      await pool.query("DELETE FROM rooms WHERE id=ANY($1::varchar[])", [
        [roomFrom, roomTo],
      ]);
      await pool.query("DELETE FROM guests WHERE id=$1", [guest]);
      await pool.query("DELETE FROM room_types WHERE id=$1", [type]);
      await pool.query("DELETE FROM system_users WHERE id=$1", [actor]);
      await pool.end();
    });
    it("transfiere las dos cocheras por 15000, preservando alojamiento facturado, pagos, estado y Caja", async () => {
      const f = await fixture(),
        before = await snapshot(f),
        original = (await charges(f.from))[0];
      const r = await request(f.from, f.body);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({
        amount: "15000.00",
        chargesTransferred: 2,
        accommodationTransferred: false,
        paymentsTransferred: 0,
      });
      expect(await snapshot(f)).toEqual(before);
      const source = await charges(f.from),
        saved = source.find((r) => r.id === f.charge);
      expect({ ...saved, billing_transfers: [] }).toEqual({
        ...original,
        billing_transfers: [],
      });
      expect(saved.billing_transfers).toHaveLength(2);
      expect(source.reduce((sum, r) => sum + Number(r.amount), 0)).toBe(0);
      expect((await charges(f.to)).map((r) => r.amount)).toEqual([
        "7500.00",
        "7500.00",
      ]);
      expect(
        (
          await pool.query("SELECT balance::text FROM folios WHERE id=$1", [
            f.f,
          ])
        ).rows[0].balance,
      ).toBe("0.00");
      expect(
        (
          await pool.query("SELECT balance::text FROM folios WHERE id=$1", [
            f.t,
          ])
        ).rows[0].balance,
      ).toBe("25000.00");
      const stored = await (
        await import("../db-storage")
      ).storage.getCharges(f.from);
      expect(
        stored.flatMap(chargeUnits).filter((c) => Number(c.amount) > 0),
      ).toEqual([]);
    });
    it("transfiere sólo la unidad marcada y el reintento conserva el mismo resultado", async () => {
      const f = await fixture();
      f.body.sources = f.body.sources.slice(1);
      const first = await request(f.from, f.body),
        second = await request(f.from, f.body);
      expect(first.status, JSON.stringify(first.body)).toBe(200);
      expect(second).toEqual(first);
      expect(await charges(f.to)).toHaveLength(1);
      const source = await (
          await import("../db-storage")
        ).storage.getCharges(f.from),
        available = source
          .flatMap(chargeUnits)
          .filter((c) => Number(c.amount) > 0);
      expect(available).toMatchObject([
        { id: sourceId(f.charge, 1), amount: 7500 },
      ]);
      expect(
        (await request(f.from, { ...f.body, requestId: randomUUID() })).status,
      ).toBe(409);
    });
    it("la facturación rechaza unidades transferidas y un importe agrupado obsoleto sin escribir documentos ni cobros", async () => {
      const f = await fixture();
      const selected = { ...f.body, sources: f.body.sources.slice(0, 1) };
      expect((await request(f.from, selected)).status).toBe(200);
      const before = await snapshot(f);
      for (const source of [sourceId(f.charge, 1), f.charge]) {
        const amount = source === f.charge ? 15000 : 7500;
        const r = await fetch(base + "/api/billing/invoices", {
          method: "POST",
          headers: { "content-type": "application/json", "x-role": "admin" },
          body: JSON.stringify({
            tipoComprobante: "cierre_habitacion",
            cliente: {
              razonSocial: "Cliente sintético",
              condicionIva: "Consumidor Final",
            },
            items: [
              {
                descripcion: "Cochera",
                cantidad: 1,
                precioUnitario: amount,
                subtotal: amount,
                subtotalNeto: amount,
                alicuotaIva: "21",
              },
            ],
            reservaId: f.from,
            sourceChargeIds: [source],
            sourceChargeAmounts: { [source]: amount },
            reservationSettlementMethod: "cuenta_corriente",
            cashFormaPago: "cuenta_corriente",
            cashFormaPagoDetalle: [{ method: "cuenta_corriente", amount }],
            ccEntityType: "guest",
            ccEntityId: guest,
            creditOperationId: randomUUID(),
            creditReapplications: [],
            ordinaryAdvanceApplications: [],
          }),
        });
        const result = await r.json();
        expect(r.status, JSON.stringify(result)).toBe(source === f.charge ? 409 : 400);
        expect(result.error).toMatch(/no existe|no es facturable|importe|saldo|excede/i);
      }
      expect(await snapshot(f)).toEqual(before);
    });
    it("doce reintentos concurrentes conservan un único resultado sin agotar conexiones", async () => {
      const f = await fixture();
      const responses = await Promise.all(
        Array.from({ length: 12 }, () => request(f.from, f.body)),
      );
      expect(responses.every((r) => r.status === 200)).toBe(true);
      expect(responses[0].body).toEqual(responses[1].body);
      expect(await charges(f.to)).toHaveLength(2);
    });
    it("solicitudes concurrentes sobre la misma unidad sólo la transfieren una vez", async () => {
      const f = await fixture();
      f.body.sources = f.body.sources.slice(0, 1);
      const r = await Promise.all([
        request(f.from, f.body),
        request(f.from, { ...f.body, requestId: randomUUID() }),
      ]);
      expect(r.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(await charges(f.to)).toHaveLength(1);
    });
    it("permite transferir por separado las dos unidades sin perder sus identidades", async () => {
      const f = await fixture();
      for (const source of f.body.sources)
        expect(
          (
            await request(f.from, {
              ...f.body,
              requestId: randomUUID(),
              sources: [source],
            })
          ).status,
        ).toBe(200);
      expect(await charges(f.to)).toHaveLength(2);
      expect(
        (await charges(f.from)).find((r) => r.id === f.charge)
          .billing_transfers,
      ).toHaveLength(2);
    });
    it.each([
      "accommodation",
      "accommodation:2026-12-11",
      "payment:historical",
    ])("rechaza el origen %s sin alterar ninguna cuenta", async (id) => {
      const f = await fixture(),
        before = await snapshot(f),
        old = await charges(f.from);
      const r = await request(f.from, {
        ...f.body,
        sources: [{ id, amountCents: 750000 }],
      });
      expect(r.status).toBe(400);
      expect(await snapshot(f)).toEqual(before);
      expect(await charges(f.from)).toEqual(old);
      expect(await charges(f.to)).toEqual([]);
    });
    it("rechaza alojamiento agregado al cuerpo, importes cambiados y unidades ajenas", async () => {
      const f = await fixture();
      expect(
        (await request(f.from, { ...f.body, includeAccommodation: true }))
          .status,
      ).toBe(400);
      expect(
        (
          await request(f.from, {
            ...f.body,
            sources: [{ ...f.body.sources[0], amountCents: 750001 }],
          })
        ).status,
      ).toBe(409);
      expect(
        (
          await request(f.from, {
            ...f.body,
            sources: [
              { id: sourceId("another-charge", 1), amountCents: 750000 },
            ],
          })
        ).status,
      ).toBe(409);
      expect(await charges(f.to)).toEqual([]);
    });
    it.each(["emitida", "autorizacion_pendiente"])(
      "bloquea una cochera con cobertura fiscal %s",
      async (estado) => {
        const f = await fixture();
        await pool.query(
          "INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,reserva_id,estado,monto_total,source_charge_ids,source_charge_amounts) VALUES('FA',9901,nextval('sales_invoices_id_seq'),'2026-12-11','Cliente sintético','Consumidor Final',7500,$1,$2,7500,$3::jsonb,$4::jsonb)",
          [
            f.from,
            estado,
            JSON.stringify([sourceId(f.charge, 1)]),
            JSON.stringify({ [sourceId(f.charge, 1)]: 7500 }),
          ],
        );
        const r = await request(f.from, f.body);
        expect(r.status).toBe(409);
        expect(await charges(f.to)).toEqual([]);
      },
    );
    it("transfiere la unidad pendiente aunque otra unidad ya tenga factura", async () => {
      const f = await fixture();
      await pool.query(
        "INSERT INTO sales_invoices(tipo_comprobante,punto_venta,numero,fecha_emision,cliente_razon_social,cliente_condicion_iva,monto_neto,reserva_id,estado,monto_total,source_charge_ids,source_charge_amounts) VALUES('FA',9901,nextval('sales_invoices_id_seq'),'2026-12-11','Cliente sintético','Consumidor Final',7500,$1,'emitida',7500,$2::jsonb,$3::jsonb)",
        [
          f.from,
          JSON.stringify([sourceId(f.charge, 1)]),
          JSON.stringify({ [sourceId(f.charge, 1)]: 7500 }),
        ],
      );
      const r = await request(f.from, {
        ...f.body,
        sources: f.body.sources.slice(1),
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.amount).toBe("7500.00");
      expect(
        (await charges(f.from)).find((row) => row.id === f.charge)
          .billing_transfers[0].unit,
      ).toBe(2);
    });
    it("conserva origen recurrente e incluidos sin crear servicios en la habitación destino", async () => {
      const f = await fixture({ recurring: true, hospitality: true });
      f.body.sources = f.body.sources.slice(0, 1);
      expect((await request(f.from, f.body)).status).toBe(200);
      const parent = (await charges(f.from)).find((r) => r.id === f.charge);
      expect(parent).toMatchObject({
        amount: "15000.00",
        description: "Cochera (x2)",
        is_recurring: true,
        unit_amount: "7500.00",
        hospitality_units: 2,
      });
      expect((await charges(f.to))[0]).toMatchObject({
        is_recurring: false,
        unit_amount: null,
        hospitality_units: null,
      });
    });
    it("revierte la operación completa si falla el cargo destino", async () => {
      const f = await fixture(),
        old = await charges(f.from),
        before = await snapshot(f);
      const name = "trf_" + randomUUID().replaceAll("-", "");
      await pool.query(
        `CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.reservation_id='${f.to}' THEN RAISE EXCEPTION 'synthetic target failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER ${name} BEFORE INSERT ON charges FOR EACH ROW EXECUTE FUNCTION ${name}()`,
      );
      try {
        expect((await request(f.from, f.body)).status).toBe(500);
        expect(await charges(f.from)).toEqual(old);
        expect(await charges(f.to)).toEqual([]);
        expect(await snapshot(f)).toEqual(before);
      } finally {
        await pool.query(
          `DROP TRIGGER ${name} ON charges; DROP FUNCTION ${name}()`,
        );
      }
      expect((await request(f.from, f.body)).status).toBe(200);
    });
    it.each(["", "restaurant", "housekeeping"])(
      "protege la acción para el rol %s",
      async (role) => {
        const f = await fixture();
        expect((await request(f.from, f.body, role)).status).toBe(
          role ? 403 : 401,
        );
        expect(await charges(f.to)).toEqual([]);
      },
    );
  },
);
