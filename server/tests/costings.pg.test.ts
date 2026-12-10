import express from "express";
import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { beforeAll, afterAll, describe, it, expect } from "vitest";
import {
  COSTINGS as P,
  emptyCosting,
  type CostingDocument,
} from "@shared/costings";
const enabled = !!process.env.DATABASE_URL;
if (enabled) {
  const u = new URL(process.env.DATABASE_URL!);
  if (
    !["127.0.0.1", "localhost"].includes(u.hostname) ||
    !u.pathname.includes("test")
  )
    throw Error("Costings tests require a local disposable test database");
}
let pool: typeof import("../db").pool, server: Server, base: string;
const prefix = `costing-test-${randomUUID()}`,
  actorId = prefix + "-actor";
const doc = (patch: Partial<CostingDocument> = {}): CostingDocument => ({
  ...emptyCosting(),
  title: prefix,
  people: 10,
  lines: [
    {
      key: randomUUID(),
      categoryId: "free-food",
      categoryName: "Cocina",
      catalogItemId: null,
      name: "Menú",
      mode: "per_person",
      quantity: "1",
      multiplier: "1",
      unit: "unidad",
      unitCost: "121",
      taxTreatment: "recoverable",
      costVatPercent: "21",
    },
  ],
  ...patch,
});
const request = (method: string, path: string, data?: any, role = "all") =>
  fetch(base + path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(role ? { "x-role": role } : {}),
    },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
async function ok(method: string, path: string, data?: any, role = "all") {
  const r = await request(method, path, data, role);
  expect(r.status, await r.clone().text()).toBe(200);
  return r.json();
}
const save = (document = doc()) => ({
  requestId: randomUUID(),
  expectedVersion: 0,
  document,
});
describe.skipIf(!enabled)(
  "independent costing HTTP, history and privacy on PostgreSQL",
  () => {
    beforeAll(async () => {
      ({ pool } = await import("../db"));
      await (await import("../costingSchema")).ensureCostingSchema();
      await pool.query(
        "INSERT INTO system_users(id,username,email,full_name,role,is_active,created_at) VALUES($1::text,$1::text,$1::text||'@invalid.test','Synthetic Costing Operator','admin','true',now())",
        [actorId],
      );
      const permissions = await import("../permissions");
      permissions.setRolePermissionsCacheForTests([
        ...Object.values(P).map((resourceKey) => ({
          role: "custom_costing_all",
          resourceKey,
        })),
        { role: "custom_costing_view", resourceKey: P.view },
        { role: "custom_costing_write_only", resourceKey: P.manage },
        { role: "custom_costing_catalog_only", resourceKey: P.catalog },
      ]);
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        const role = req.header("x-role");
        req.isAuthenticated = (() => !!role) as any;
        if (role)
          req.user = {
            id: actorId,
            username: "Synthetic Operator",
            fullName: "Synthetic Operator",
            role: "custom_costing_" + role,
          } as any;
        next();
      });
      (await import("../costings")).registerCostingRoutes(app);
      server = app.listen(0, "127.0.0.1");
      await new Promise<void>((r) => server.once("listening", r));
      base = `http://127.0.0.1:${(server.address() as any).port}/api/costings`;
    }, 30000);
    afterAll(async () => {
      if (server) await new Promise<void>((r) => server.close(() => r()));
      if (pool)
        await pool.query("DELETE FROM system_users WHERE id=$1", [actorId]);
    });
    it("keeps configured reference costs and inactive flags across idempotent startup", async () => {
      const catalog = await ok("GET", "/catalog");
      const item = catalog.items.find((i: any) => i.id === "costing:item:main");
      const { id, version, ...fields } = item;
      await ok("PATCH", `/catalog/items/${id}`, {
        ...fields,
        requestId: randomUUID(),
        expectedVersion: version,
        unitCost: "777",
        active: false,
      });
      await (await import("../costingSchema")).ensureCostingSchema();
      const after = await ok("GET", "/catalog");
      expect(after.items.find((i: any) => i.id === id)).toMatchObject({
        unitCost: "777",
        active: false,
        version: version + 1,
      });
    });
    it("gates reads, history, catalog and writes with independent fine permissions", async () => {
      const initial = await ok("POST", "/", save());
      for (const path of [
        "/",
        "/catalog",
        `/${initial.id}`,
        `/${initial.id}/versions/1`,
      ]) {
        expect((await request("GET", path, undefined, "")).status).toBe(401);
        for (const role of ["none", "write_only", "catalog_only"])
          expect((await request("GET", path, undefined, role)).status).toBe(
            403,
          );
        const r = await request("GET", path, undefined, "view");
        expect(r.status).toBe(200);
        expect(r.headers.get("cache-control")).toBe("private, no-store");
      }
      expect((await request("POST", "/", save(), "view")).status).toBe(403);
      expect(
        (
          await request(
            "POST",
            "/catalog/categories",
            {
              requestId: randomUUID(),
              expectedVersion: 0,
              name: prefix + "-forged",
              active: true,
            },
            "view",
          )
        ).status,
      ).toBe(403);
      expect(
        (await request("POST", "/", { ...save(), actorId: "forged" })).status,
      ).toBe(400);
    });
    it("preserves immutable snapshots independently of catalog edits and archives", async () => {
      const category = await ok("POST", "/catalog/categories", {
        requestId: randomUUID(),
        expectedVersion: 0,
        name: prefix + "-category",
        active: true,
      });
      const itemInput = {
        requestId: randomUUID(),
        expectedVersion: 0,
        categoryId: category.id,
        name: "Staff",
        mode: "quantity",
        quantity: "5",
        multiplier: "2",
        unit: "jornadas",
        unitCost: "52200",
        taxTreatment: "effective",
        costVatPercent: "21",
        active: true,
      };
      const item = await ok("POST", "/catalog/items", itemInput);
      const document = doc({
        lines: [
          {
            ...doc().lines[0],
            categoryId: category.id,
            categoryName: prefix + "-category",
            catalogItemId: item.id,
            name: "Staff",
            mode: "quantity",
            quantity: "5",
            multiplier: "2",
            unitCost: "52200",
            taxTreatment: "effective",
          },
        ],
      });
      const created = await ok("POST", "/", save(document));
      expect(created.totals.costCents).toBe(52200000);
      await ok("PATCH", `/catalog/items/${item.id}`, {
        ...itemInput,
        requestId: randomUUID(),
        expectedVersion: 1,
        unitCost: "99999",
        active: false,
      });
      await ok("PATCH", `/catalog/categories/${category.id}`, {
        requestId: randomUUID(),
        expectedVersion: 1,
        name: prefix + "-renamed",
        active: false,
      });
      const old = await ok("GET", `/${created.id}/versions/1`);
      expect(old.document).toEqual(document);
      expect(old.totals.costCents).toBe(52200000);
      await expect(
        pool.query(
          "UPDATE costing_versions SET document=$1 WHERE sheet_id=$2",
          [{}, created.id],
        ),
      ).rejects.toThrow(/COSTING_VERSION_IMMUTABLE/);
      await expect(
        pool.query("DELETE FROM costing_versions WHERE sheet_id=$1", [
          created.id,
        ]),
      ).rejects.toThrow(/COSTING_VERSION_IMMUTABLE/);
      const audit = (
        await pool.query(
          "SELECT user_id,user_name,details FROM audit_logs WHERE module='costings' AND entity_id=$1",
          [created.id],
        )
      ).rows;
      expect(audit[0]).toMatchObject({
        user_id: actorId,
        user_name: "Synthetic Operator",
      });
      expect(JSON.stringify(audit)).not.toMatch(/52200|Staff/);
    });
    it("uses compare-and-swap versions and serializes identical retries without duplicate records", async () => {
      const body = save(),
        results = await Promise.all([
          ok("POST", "/", body),
          ok("POST", "/", body),
        ]);
      expect(results[0].id).toBe(results[1].id);
      const id = results[0].id;
      expect(
        (
          await pool.query(
            "SELECT count(*)::int AS n FROM costing_versions WHERE sheet_id=$1",
            [id],
          )
        ).rows[0].n,
      ).toBe(1);
      expect(
        (
          await request("POST", "/", {
            ...body,
            document: { ...body.document, title: "different" },
          })
        ).status,
      ).toBe(409);
      const edits = await Promise.all([
        request("PUT", `/${id}`, {
          requestId: randomUUID(),
          expectedVersion: 1,
          document: { ...body.document, people: 20 },
        }),
        request("PUT", `/${id}`, {
          requestId: randomUUID(),
          expectedVersion: 1,
          document: { ...body.document, people: 30 },
        }),
      ]);
      expect(edits.map((r) => r.status).sort()).toEqual([200, 409]);
      const current = await ok("GET", `/${id}`);
      expect(current.version).toBe(2);
      expect(current.history).toHaveLength(2);
      expect((await ok("GET", `/${id}/versions/1`)).document.people).toBe(10);
    });
    it("saves drafts with unknown costs, requires completeness for ready, and allows a confirmed zero", async () => {
      const document = doc();
      document.lines[0].unitCost = null;
      const created = await ok("POST", "/", save(document));
      expect(created.totals).toMatchObject({ complete: false, pending: 1 });
      expect(
        (
          await request("PUT", `/${created.id}`, {
            requestId: randomUUID(),
            expectedVersion: 1,
            document: { ...document, status: "ready" },
          })
        ).status,
      ).toBe(400);
      const ready = await ok("PUT", `/${created.id}`, {
        requestId: randomUUID(),
        expectedVersion: 1,
        document: {
          ...document,
          status: "ready",
          lines: [{ ...document.lines[0], unitCost: "0" }],
        },
      });
      expect(ready.totals).toMatchObject({ complete: true, costCents: 0 });
    });
    it("duplicates a historical version as a cost or reusable template, with no quote or financial side effects", async () => {
      const financial = async () =>
        (
          await pool.query(
            "SELECT jsonb_build_object('quotes',(SELECT count(*) FROM presupuestos),'reservations',(SELECT count(*) FROM reservations),'cash',(SELECT count(*) FROM cash_movements),'charges',(SELECT count(*) FROM charges),'stock',(SELECT coalesce(sum(current_stock),0) FROM inventory_items)) AS snapshot",
          )
        ).rows[0].snapshot;
      const before = await financial(),
        original = await ok("POST", "/", save());
      await ok("PUT", `/${original.id}`, {
        requestId: randomUUID(),
        expectedVersion: 1,
        document: { ...original.document, people: 99, status: "archived" },
      });
      const copy = await ok("POST", `/${original.id}/duplicate`, {
        requestId: randomUUID(),
        sourceVersion: 1,
        title: prefix + "-template",
        isTemplate: true,
      });
      expect(copy).toMatchObject({
        version: 1,
        document: {
          title: prefix + "-template",
          people: 10,
          isTemplate: true,
          status: "draft",
        },
      });
      expect(copy.id).not.toBe(original.id);
      expect(
        (
          await ok(
            "GET",
            "/?templates=1&search=" + encodeURIComponent(prefix + "-template"),
          )
        ).items.map((r: any) => r.id),
      ).toContain(copy.id);
      expect(
        (
          await ok("GET", "/?archived=1&search=" + encodeURIComponent(prefix))
        ).items.map((r: any) => r.id),
      ).toContain(original.id);
      expect(await financial()).toEqual(before);
      expect(
        (
          await request("POST", "/", {
            ...save(),
            document: { ...doc(), quoteId: "forged-link" },
          })
        ).status,
      ).toBe(400);
    });
  },
);
