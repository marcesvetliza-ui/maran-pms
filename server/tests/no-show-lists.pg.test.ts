import { randomUUID } from "node:crypto";
import express from "express";
import type { Server } from "node:http";
import pg from "pg";
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { storage } from "../db-storage";
import { registerReservationsRoutes } from "../routes/reservations";
import { registerDepartureRoutes } from "../routes/departures";
import { requireAuth } from "../auth";
const url = process.env.DATABASE_URL;
const enabled = !!url && process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true";
if (
  enabled &&
  (!["localhost", "127.0.0.1"].includes(new URL(url!).hostname) ||
    !/test/i.test(new URL(url!).pathname))
)
  throw Error("Disposable local test database required");
const pool = enabled ? new pg.Pool({ connectionString: url }) : null;
describe.skipIf(!enabled)(
  "Separación de salidas reales y no-shows pendientes",
  () => {
    const prefix = "no-show-list-" + randomUUID();
    const id = (key: string) => `${prefix}-${key}`;
    let server: Server, endpoint: string;
    const ids: string[] = [];
    const query = (sql: string, params?: unknown[]) => pool!.query(sql, params);
    async function add(
      key: string,
      status: string,
      from = "2026-12-03",
      to = "2026-12-04",
      amount = "294000.00",
    ) {
      const recordId = id(key);
      ids.push(recordId);
      await query(
        "INSERT INTO rooms(id,room_number,room_type_id,status) VALUES($1,$2,$3,'available')",
        [recordId, recordId, id("type")],
      );
      await query(
        `INSERT INTO reservations(id,reservation_code,guest_id,room_type_id,room_id,rate_plan_id,check_in_date,check_out_date,nights,number_of_guests,base_rate_per_night,final_rate_per_night,total_room_amount,status,notes,created_at)
      VALUES($1::text,$1::text,$2,$3,$1::text,$4,$5,$6,2,2,170000,147000,$7,$8,'PAGA PAX',now())`,
        [
          recordId,
          id("guest"),
          id("type"),
          id("rate"),
          from,
          to,
          amount,
          status,
        ],
      );
      return recordId;
    }
    beforeAll(async () => {
      vi.setSystemTime(new Date("2026-12-04T15:00:00Z"));
      await query(
        "INSERT INTO room_types(id,code,name) VALUES($1::text,$1::text,'Ejecutiva de prueba')",
        [id("type")],
      );
      await query(
        "INSERT INTO guests(id,first_name,last_name,phone,email) VALUES($1,'Persona','de Prueba','123456','fixture@example.invalid')",
        [id("guest")],
      );
      await query(
        "INSERT INTO rate_plans(id,name,room_type_id,base_rate) VALUES($1,'Tarifa acordada',$2,147000)",
        [id("rate"), id("type")],
      );
      for (const status of ["confirmed", "pending", "tentative", "web_checkin"])
        await add(status, status);
      await add("before-departure", "confirmed", "2026-12-03", "2026-12-10");
      await add("after-departure", "pending", "2026-12-01", "2026-12-02");
      for (const status of [
        "checked_in",
        "checked_out",
        "cancelled",
        "no_show",
      ])
        await add(status, status);
      await add("early-checkout", "checked_in", "2026-12-03", "2026-12-10");
      await add("today", "confirmed", "2026-12-04", "2026-12-05");
      await add("future", "confirmed", "2026-12-05", "2026-12-06");
      await add("exchange", "confirmed", "2026-12-03", "2026-12-04", "0.00");
      await query(
        "UPDATE reservations SET final_rate_per_night=0,base_rate_per_night=0,notes='[Tarifa $0: CANJE]' WHERE id=$1",
        [id("exchange")],
      );
      const app = express();
      app.use(express.json());
      app.use((req: any, _res, next) => {
        req.isAuthenticated = () =>
          req.headers["x-fixture-anonymous"] !== "true";
        req.user = {
          id: "synthetic",
          role: "admin",
          username: "Synthetic reception",
        };
        next();
      });
      app.use("/api", requireAuth);
      registerReservationsRoutes(app);
      registerDepartureRoutes(app);
      server = await new Promise<Server>((resolve) => {
        const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
      });
      endpoint = `http://127.0.0.1:${(server.address() as any).port}`;
    });
    afterAll(async () => {
      if (server)
        await new Promise<void>((resolve) => server.close(() => resolve()));
      if (pool) {
        await query(
          "DELETE FROM reservation_changelog WHERE reservation_id=ANY($1::varchar[])",
          [ids],
        );
        await query("DELETE FROM reservations WHERE id=ANY($1::varchar[])", [
          ids,
        ]);
        await query("DELETE FROM rooms WHERE id=ANY($1::varchar[])", [ids]);
        await query("DELETE FROM rate_plans WHERE id=$1", [id("rate")]);
        await query("DELETE FROM guests WHERE id=$1", [id("guest")]);
        await query("DELETE FROM room_types WHERE id=$1", [id("type")]);
        await pool.end();
      }
      vi.useRealTimers();
    });
    async function list(path: string) {
      const response = await fetch(endpoint + path);
      expect(response.status).toBe(200);
      return (await response.json()).filter((r: any) =>
        r.id.startsWith(prefix),
      );
    }
    it("sólo presenta en salidas reservas que hicieron check-in y preserva el acceso a salidas anticipadas", async () => {
      for (const path of [
        "/api/reservations/check-out",
        "/api/dashboard/departures",
      ])
        expect((await list(path)).map((r: any) => r.id).sort()).toEqual(
          [id("checked_in"), id("early-checkout")].sort(),
        );
    });
    it("clasifica el ingreso vencido sin depender del día de salida y no duplica reservas entre listas", async () => {
      const noShows = await list("/api/reservations/no-shows");
      const departures = await storage.getReservationsForCheckOut();
      expect(noShows.map((r: any) => r.id).sort()).toEqual(
        [
          "confirmed",
          "pending",
          "tentative",
          "web_checkin",
          "before-departure",
          "after-departure",
          "exchange",
        ]
          .map(id)
          .sort(),
      );
      expect(
        noShows.some((r: any) => departures.some((d) => d.id === r.id)),
      ).toBe(false);
    });
    it("devuelve datos completos en el mismo formato que las reservas normales y conserva los canjes de tarifa cero", async () => {
      const noShows = await list("/api/reservations/no-shows"),
        row = noShows.find((r: any) => r.id === id("confirmed"));
      expect(row).toMatchObject({
        guest: { firstName: "Persona", lastName: "de Prueba", phone: "123456" },
        room: {
          roomNumber: id("confirmed"),
          roomType: { name: "Ejecutiva de prueba" },
        },
        ratePlan: { name: "Tarifa acordada" },
        finalRatePerNight: "147000.00",
        totalRoomAmount: "294000.00",
        reservationCode: id("confirmed"),
        notes: "PAGA PAX",
      });
      expect(row).not.toHaveProperty("check_in_date");
      expect(row.guest).not.toHaveProperty("first_name");
      expect(noShows.find((r: any) => r.id === id("exchange"))).toMatchObject({
        finalRatePerNight: "0.00",
        totalRoomAmount: "0.00",
        notes: "[Tarifa $0: CANJE]",
      });
    });
    it("pasa a no-show al cambiar el día argentino, no al cambiar el día UTC", async () => {
      try {
        vi.setSystemTime(new Date("2026-12-05T02:59:59Z"));
        expect(
          (await storage.getReservationsForNoShow()).some(
            (r) => r.id === id("today"),
          ),
        ).toBe(false);
        vi.setSystemTime(new Date("2026-12-05T03:00:00Z"));
        expect(
          (await storage.getReservationsForNoShow()).some(
            (r) => r.id === id("today"),
          ),
        ).toBe(true);
      } finally {
        vi.setSystemTime(new Date("2026-12-04T15:00:00Z"));
      }
    });
    it("consultar las bandejas no modifica estados, habitaciones, tarifas ni genera cobros", async () => {
      const snapshot = async () => ({
        reservations: (
          await query(
            "SELECT * FROM reservations WHERE id=ANY($1::varchar[]) ORDER BY id",
            [ids],
          )
        ).rows,
        rooms: (
          await query(
            "SELECT * FROM rooms WHERE id=ANY($1::varchar[]) ORDER BY id",
            [ids],
          )
        ).rows,
        payments: (
          await query(
            "SELECT * FROM payments WHERE reservation_id=ANY($1::varchar[]) ORDER BY id",
            [ids],
          )
        ).rows,
        charges: (
          await query(
            "SELECT * FROM charges WHERE reservation_id=ANY($1::varchar[]) ORDER BY id",
            [ids],
          )
        ).rows,
      });
      const before = await snapshot();
      await list("/api/reservations/no-shows");
      await list("/api/dashboard/departures");
      expect(await snapshot()).toEqual(before);
    });
    it("permite cerrar explícitamente una ausencia con pre check-in web sin alterar tarifas ni crear cobros", async () => {
      const before = (
        await query(
          "SELECT total_room_amount,final_rate_per_night FROM reservations WHERE id=$1",
          [id("web_checkin")],
        )
      ).rows[0];
      const response = await fetch(
        endpoint + `/api/reservations/${id("web_checkin")}/no-show`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ withCharge: false }),
        },
      );
      expect(response.status).toBe(200);
      const saved = (
        await query(
          "SELECT status,total_room_amount,final_rate_per_night FROM reservations WHERE id=$1",
          [id("web_checkin")],
        )
      ).rows[0];
      expect(saved).toEqual({ ...before, status: "no_show" });
      expect(
        (await list("/api/reservations/no-shows")).some(
          (r: any) => r.id === id("web_checkin"),
        ),
      ).toBe(false);
      expect(
        (await list("/api/dashboard/departures")).some(
          (r: any) => r.id === id("web_checkin"),
        ),
      ).toBe(false);
      expect(
        (
          await query("SELECT id FROM payments WHERE reservation_id=$1", [
            id("web_checkin"),
          ])
        ).rows,
      ).toEqual([]);
    });
    it("requiere autenticación para consultar los no-shows", async () => {
      expect(
        (
          await fetch(endpoint + "/api/reservations/no-shows", {
            headers: { "x-fixture-anonymous": "true" },
          })
        ).status,
      ).toBe(401);
    });
  },
);
