import express from "express";
import type { Server } from "node:http";
import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
const enabled =
  !!process.env.DATABASE_URL &&
  process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true";
describe.skipIf(!enabled)(
  "Personal dashboard: real permissions and account-owned persistence",
  () => {
    const prefix = "dashboard-" + randomUUID();
    const role = "custom_" + prefix;
    let pool: typeof import("../db").pool, server: Server, base: string;
    async function api(who: string, method = "GET", body?: unknown, path = "") {
      return fetch(base + "/api/dashboard/personal" + path, {
        method,
        headers: {
          "content-type": "application/json",
          ...(who ? { "x-fixture": who } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    }
    beforeAll(async () => {
      const url = new URL(process.env.DATABASE_URL!);
      if (
        !["localhost", "127.0.0.1"].includes(url.hostname) ||
        !/test/.test(url.pathname)
      )
        throw Error("Disposable local test database required");
      ({ pool } = await import("../db"));
      for (const key of ["sidebar:/", "sidebar:/spa"])
        await pool.query(
          "INSERT INTO role_permissions(role,resource_key) VALUES($1,$2)",
          [role, key],
        );
      for (const who of ["one", "two"])
        await pool.query(
          "INSERT INTO system_users(id,username,password,full_name,email,role,is_active,created_at) VALUES($1::text,$1::text,'fixture',$1::text,'fixture@example.invalid',$2,'true',now())",
          [prefix + who, role],
        );
      await (await import("../permissions")).loadRolePermissionsCache();
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        const who = req.header("x-fixture");
        req.isAuthenticated = (() =>
          !!who && ["one", "two"].includes(who)) as any;
        if (who) req.user = { id: prefix + who, role } as any;
        next();
      });
      app.use((await import("../customRoleAccess")).customRoleAccess);
      (await import("../personalDashboard")).registerPersonalDashboard(app);
      server = await new Promise((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
      });
      base = `http://127.0.0.1:${(server.address() as any).port}`;
    });
    afterAll(async () => {
      if (server)
        await new Promise<void>((resolve) => server.close(() => resolve()));
      if (pool) {
        await pool.query("DELETE FROM system_settings WHERE key=ANY($1)", [
          ["one", "two"].map((w) => "dashboard:user:" + prefix + w),
        ]);
        await pool.query("DELETE FROM role_permissions WHERE role=$1", [role]);
        await pool.query("DELETE FROM system_users WHERE id=ANY($1)", [
          [prefix + "one", prefix + "two"],
        ]);
        await (await import("../permissions")).loadRolePermissionsCache();
      }
      vi.restoreAllMocks();
    });
    it("requires authentication before reading or saving a preference", async () => {
      expect((await api("")).status).toBe(401);
      expect((await api("", "PUT", { reset: true })).status).toBe(401);
    });
    it("persists one user's hidden card across sessions without altering another user", async () => {
      const original = await (await api("two")).json();
      expect(original.cards).toContainEqual({ id: "spa", visible: true });
      const save = await api("one", "PUT", {
        version: 1,
        cards: [{ id: "spa", visible: false }],
      });
      expect(save.status).toBe(200);
      expect(save.headers.get("cache-control")).toBe("private, no-store");
      expect((await (await api("one")).json()).cards).toEqual([
        { id: "spa", visible: false },
      ]);
      expect(await (await api("two")).json()).toEqual(original);
      const stored = (
        await pool.query(
          "SELECT value,updated_by FROM system_settings WHERE key=$1",
          ["dashboard:user:" + prefix + "one"],
        )
      ).rows[0];
      expect(JSON.parse(stored.value).cards).toEqual([
        { id: "spa", visible: false },
      ]);
      expect(stored.updated_by).toBe(prefix + "one");
      expect(
        (
          await api("one", "PUT", {
            version: 1,
            cards: [],
            userId: prefix + "two",
          })
        ).status,
      ).toBe(400);
    });
    it("uses the canonical reader only for authorized cards; revoked permissions remove saved access", async () => {
      const { storage } = await import("../db-storage");
      const spy = vi.spyOn(storage, "getDashboardStats");
      expect((await api("one", "GET", undefined, "/data/hotel")).status).toBe(
        403,
      );
      expect(spy).not.toHaveBeenCalled();
      expect((await api("one", "GET", undefined, "/data/spa")).status).toBe(
        200,
      );
      await pool.query(
        "DELETE FROM role_permissions WHERE role=$1 AND resource_key='sidebar:/spa'",
        [role],
      );
      await (await import("../permissions")).loadRolePermissionsCache();
      expect((await (await api("one")).json()).cards).toEqual([]);
      expect((await api("one", "GET", undefined, "/data/spa")).status).toBe(
        403,
      );
      await pool.query(
        "INSERT INTO role_permissions(role,resource_key) VALUES($1,'sidebar:/spa')",
        [role],
      );
      await (await import("../permissions")).loadRolePermissionsCache();
      expect(
        (await (await api("one", "PUT", { reset: true })).json()).cards,
      ).toEqual([{ id: "spa", visible: true }]);
    });
  },
);
