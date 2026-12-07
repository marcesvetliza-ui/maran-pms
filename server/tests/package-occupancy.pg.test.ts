import express from "express";
import pg from "pg";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { beforeAll, afterAll, expect, it, describe, vi } from "vitest";
import { resolvePackagePrice } from "@shared/packagePricing";
const url = process.env.DATABASE_URL;
const enabled =
  !!url &&
  process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true" &&
  ["localhost", "127.0.0.1"].includes(new URL(url!).hostname);
describe.skipIf(!enabled)(
  "Paquetes por ocupación sobre PostgreSQL aislado",
  () => {
    let admin: pg.Pool,
      db: typeof import("../db"),
      database: string,
      server: Server,
      endpoint: string,
      ddl: string;
    let current: any;
    const fixture = "occupancy-" + randomUUID();
    const call = (p: string, method = "GET", body?: unknown) =>
      fetch(endpoint + p, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const body = () => ({
      name: "Escapada de prueba",
      nights: 2,
      basePrice: "1000.00",
      items: [
        {
          itemType: "dinner",
          description: "Cena incluida",
          quantity: 2,
          unitValue: "15.00",
        },
      ],
      roomPrices: [
        {
          roomTypeId: "premium",
          price: "1600.00",
          extraAmount: "600.00",
          occupancyPrices: { "1": "1.200,00", "2": "2100.00", "3": "2800.01" },
        },
      ],
    });
    beforeAll(async () => {
      admin = new pg.Pool({ connectionString: url });
      database =
        "package_occupancy_" + randomUUID().replaceAll("-", "") + "_test";
      await admin.query(`CREATE DATABASE "${database}"`);
      const target = new URL(url!);
      target.pathname = "/" + database;
      vi.stubEnv("DATABASE_URL", target.toString());
      db = await import("../db");
      await db.pool
        .query(`CREATE TABLE room_types(id varchar PRIMARY KEY,code text NOT NULL,name text NOT NULL,description text,base_occupancy integer DEFAULT 2,max_occupancy integer DEFAULT 3,public_description text,amenities text[],photos text[],sort_order integer DEFAULT 0,show_in_booking boolean DEFAULT true);
   CREATE TABLE packages(id varchar PRIMARY KEY DEFAULT gen_random_uuid(),code text UNIQUE NOT NULL,name text NOT NULL,description text,room_type_id varchar,nights integer DEFAULT 1,base_price numeric(12,2) NOT NULL,discount_percent numeric(5,2),valid_from date,valid_until date,status text DEFAULT 'active',included_services text[],terms text,created_at timestamp NOT NULL);
   CREATE TABLE package_items(id varchar PRIMARY KEY DEFAULT gen_random_uuid(),package_id varchar NOT NULL,item_type text NOT NULL,description text NOT NULL,quantity integer DEFAULT 1,unit_value numeric(10,2));
   CREATE TABLE package_room_prices(id varchar PRIMARY KEY DEFAULT gen_random_uuid(),package_id varchar NOT NULL,room_type_id varchar NOT NULL,price numeric(12,2) NOT NULL,extra_amount numeric(12,2) DEFAULT 0);
   INSERT INTO room_types(id,code,name) VALUES('premium','PREM','Premium');
   INSERT INTO packages(id,code,name,base_price,created_at) VALUES('legacy','LEGACY','Anterior',1000,now());INSERT INTO package_room_prices(id,package_id,room_type_id,price,extra_amount) VALUES('legacy-price','legacy','premium',1600,600);
   CREATE TABLE reservations(id varchar PRIMARY KEY,number_of_guests int,total_room_amount numeric(12,2),nightly_pricing jsonb);
   INSERT INTO reservations VALUES('agreed',2,999.99,'[{"date":"2026-11-01","rateCents":99999,"discountCents":0}]');`);
      ddl = (await import("../migrate")).PACKAGE_OCCUPANCY_PRICES_DDL;
      await db.pool.query(ddl);
      const { storage } = await import("../db-storage");
      vi.spyOn(storage, "generatePackageCode").mockImplementation(
        () => fixture + "-" + randomUUID(),
      );
      const app = express();
      app.use(express.json());
      (await import("../routes/packages")).registerPackagesRoutes(app);
      server = await new Promise((r) => {
        const s = app.listen(0, "127.0.0.1", () => r(s));
      });
      endpoint = "http://127.0.0.1:" + (server.address() as any).port;
    }, 60000);
    afterAll(async () => {
      if (server) await new Promise<void>((r) => server.close(() => r()));
      if (db) await db.pool.end();
      if (admin) {
        await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);
        await admin.end();
      }
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    });
    it("migra sin reescribir importes anteriores y vuelve a ejecutar sin pérdida", async () => {
      await db.pool.query(ddl);
      const pkg = await (await call("/api/packages/legacy")).json();
      expect(pkg.roomPrices[0]).toMatchObject({
        id: "legacy-price",
        price: "1600.00",
        extraAmount: "600.00",
        occupancyPrices: {},
      });
      expect(resolvePackagePrice(pkg, "premium", 2).price).toBe("1600.00");
    });
    it("crea y recupera el paquete completo con totales de 1, 2 y 3 personas", async () => {
      const r = await call("/api/packages", "POST", body());
      expect(r.status).toBe(201);
      current = await r.json();
      expect(current.items).toHaveLength(1);
      expect(current.roomPrices[0].occupancyPrices).toEqual({
        "1": "1200.00",
        "2": "2100.00",
        "3": "2800.01",
      });
      expect(resolvePackagePrice(current, "premium", 3).price).toBe("2800.01");
      expect(resolvePackagePrice(current, "premium", 4).price).toBe("1600.00");
      expect(
        (await (await call("/api/packages/active")).json()).some(
          (p: any) => p.id === current.id,
        ),
      ).toBe(true);
    });
    it("crea servicios sin descripción adicional usando su tipo y conserva cantidades y tarifas", async () => {
      const data = {
        ...body(),
        items: [
          { itemType: "breakfast", description: "", quantity: 2 },
          { itemType: "dinner", description: "   ", quantity: 3 },
          { itemType: "other", description: "Cuchillo de regalo", quantity: 1 },
        ],
      };
      const response = await call("/api/packages", "POST", data);
      expect(response.status).toBe(201);
      const saved = await response.json();
      expect(saved.items.map((i: any) => [i.itemType, i.description, i.quantity])).toEqual([
        ["breakfast", "Desayuno", 2], ["dinner", "Cena", 3], ["other", "Cuchillo de regalo", 1],
      ]);
      expect(saved.roomPrices[0].occupancyPrices).toEqual({ "1": "1200.00", "2": "2100.00", "3": "2800.01" });
    });
    it("identifica el servicio inválido en español sin crear un paquete parcial", async () => {
      const before = (await db.pool.query("SELECT count(*) FROM packages")).rows;
      const response = await call("/api/packages", "POST", {
        ...body(), items: [{ itemType: "dinner", description: "Cena", quantity: 0 }],
      });
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe("Servicio incluido 1: ingresá una cantidad entera mayor a cero");
      expect((await db.pool.query("SELECT count(*) FROM packages")).rows).toEqual(before);
    });
    it("edita sin cambiar identificadores de servicios ni revalorizar reservas guardadas", async () => {
      const before = (await db.pool.query("SELECT * FROM reservations")).rows;
      const data = {
        ...body(),
        name: "Escapada editada",
        items: current.items.map((i: any) => ({ ...i, description: "", quantity: 3 })),
        roomPrices: current.roomPrices.map((r: any) => ({
          ...r,
          occupancyPrices: { "1": "1250.00", "2": "2200.00", "3": "2900.00" },
        })),
      };
      const r = await call("/api/packages/" + current.id, "PATCH", data);
      expect(r.status).toBe(200);
      const saved = await r.json();
      expect(saved.roomPrices[0].id).toBe(current.roomPrices[0].id);
      expect(saved.items[0].id).toBe(current.items[0].id);
      expect(saved.items[0].quantity).toBe(3);
      expect(saved.items[0].description).toBe("Cena");
      expect(saved.items[0].unitValue).toBe("15.00");
      expect((await db.pool.query("SELECT * FROM reservations")).rows).toEqual(
        before,
      );
      current = saved;
    });
    it("rechaza una ocupación inválida antes de escribir y revierte una fila ajena", async () => {
      const before = await (await call("/api/packages/" + current.id)).json();
      expect(
        (
          await call("/api/packages/" + current.id, "PATCH", {
            name: "No guardar",
            roomPrices: [
              {
                roomTypeId: "premium",
                price: 12,
                occupancyPrices: { "2": -1 },
              },
            ],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await call("/api/packages/" + current.id, "PATCH", {
            name: "No guardar",
            items: [
              {
                id: "ajeno",
                itemType: "dinner",
                description: "Ajeno",
                quantity: 1,
              },
            ],
          })
        ).status,
      ).toBe(409);
      expect(await (await call("/api/packages/" + current.id)).json()).toEqual(
        before,
      );
    });
    it("un fallo al guardar una tarifa revierte también los servicios y el nombre", async () => {
      const before = await (await call("/api/packages/" + current.id)).json();
      await db.pool.query(
        `CREATE FUNCTION fail_package_price() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.occupancy_prices->>'3'='999.00' THEN RAISE EXCEPTION 'synthetic package failure';END IF;RETURN NEW;END $$;CREATE TRIGGER fail_package_price BEFORE UPDATE ON package_room_prices FOR EACH ROW EXECUTE FUNCTION fail_package_price()`,
      );
      try {
        const r = await call("/api/packages/" + current.id, "PATCH", {
          name: "Nombre fallido",
          items: current.items.map((i: any) => ({ ...i, quantity: 9 })),
          roomPrices: current.roomPrices.map((r: any) => ({
            ...r,
            occupancyPrices: { "3": "999.00" },
          })),
        });
        expect(r.status).toBe(500);
        expect(
          await (await call("/api/packages/" + current.id)).json(),
        ).toEqual(before);
      } finally {
        await db.pool.query(
          "DROP TRIGGER fail_package_price ON package_room_prices;DROP FUNCTION fail_package_price()",
        );
      }
    });
    it("duplica extras y ocupaciones sin compartir los cambios con el original", async () => {
      const response = await call(
        "/api/packages/" + current.id + "/duplicate",
        "POST",
      );
      expect(response.status).toBe(201);
      const copy = await response.json();
      expect(copy.status).toBe("inactive");
      expect(copy.roomPrices[0]).toMatchObject({
        extraAmount: "600.00",
        occupancyPrices: current.roomPrices[0].occupancyPrices,
      });
      expect(copy.items[0].id).not.toBe(current.items[0].id);
      expect(
        (
          await call(
            "/api/package-room-prices/" + copy.roomPrices[0].id,
            "PATCH",
            { occupancyPrices: { "2": "500.00" } },
          )
        ).status,
      ).toBe(200);
      expect(
        (await (await call("/api/packages/" + current.id)).json()).roomPrices[0]
          .occupancyPrices["2"],
      ).toBe("2200.00");
    });
    it("mantiene las API anteriores: cambiar sólo el precio no borra las ocupaciones", async () => {
      const id = current.roomPrices[0].id;
      let r = await call("/api/package-room-prices/" + id, "PATCH", {
        price: "1.700,00",
      });
      expect(r.status).toBe(200);
      let row = await r.json();
      expect(row.price).toBe("1700.00");
      expect(row.occupancyPrices["2"]).toBe("2200.00");
      r = await call("/api/package-room-prices/" + id, "PATCH", {
        occupancyPrices: null,
      });
      expect(r.status).toBe(200);
      row = await r.json();
      expect(row.occupancyPrices).toEqual({});
      expect(row.price).toBe("1700.00");
      r = await call("/api/packages/legacy/room-prices", "POST", {
        roomTypeId: "premium",
        price: 0,
        occupancyPrices: { "1": 0 },
      });
      expect(r.status).toBe(201);
      expect((await r.json()).occupancyPrices).toEqual({ "1": "0.00" });
    });
    it("volver a migrar conserva las tarifas configuradas", async () => {
      const before = (
        await db.pool.query("SELECT * FROM package_room_prices ORDER BY id")
      ).rows;
      await db.pool.query(ddl);
      expect(
        (await db.pool.query("SELECT * FROM package_room_prices ORDER BY id"))
          .rows,
      ).toEqual(before);
    });
  },
);
