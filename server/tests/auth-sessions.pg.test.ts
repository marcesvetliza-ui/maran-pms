import express from "express";
import passport from "passport";
import type { Server } from "node:http";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type pg from "pg";

// Exercise the actual Passport cookie, PostgreSQL session store and account
// lookup. Only random, suite-owned users and session IDs are removed.
const suite = process.env.DATABASE_URL && process.env.ALLOW_DESTRUCTIVE_PG_TESTS === "true"
  ? describe : describe.skip;
const userIds: string[] = [], userNames: string[] = [], sessionIds = new Set<string>();
const password = "synthetic-session-fixture-password";
let pool: pg.Pool, server: Server | undefined, baseUrl = "", passwordHash = "";

suite("Sessions reflect the current account state", () => {
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL!);
    if (process.env.NODE_ENV === "production" || !["localhost", "127.0.0.1"].includes(url.hostname)) {
      throw new Error("Session tests require an explicitly allowed local disposable database");
    }
    vi.stubEnv("SESSION_SECRET", "synthetic-session-signing-key-for-local-tests");
    const auth = await import("../auth");
    pool = (await import("../db")).pool;
    passwordHash = await auth.hashPassword(password);
    const { setRolePermissionsCacheForTests } = await import("../permissions");
    setRolePermissionsCacheForTests([{ role: "admin", resourceKey: "api:admin:security" }]);

    const app = express();
    app.use(express.json());
    auth.setupAuth(app);
    app.post("/__test/login", passport.authenticate("local"), (req, res) => {
      sessionIds.add(req.sessionID);
      res.json({ id: req.user!.id });
    });
    app.get("/__test/private", auth.requireAuth, (req, res) => res.json({ id: req.user!.id }));
    app.get("/__test/admin", auth.requireRole(["admin"]), (_req, res) => res.json({ ok: true }));
    app.get("/__test/permission", auth.requirePermission("api:admin:security"), (_req, res) => res.json({ ok: true }));
    app.post("/__test/pending", auth.requireAuth, (req, res) => {
      req.session.pending2FA = true;
      // Exercise a slower store too: express-session may send headers and most
      // of the JSON body before its asynchronous save has finished.
      if (req.get("x-test-delayed-save") === "true") {
        const save = req.session.save.bind(req.session);
        req.session.save = callback => {
          setTimeout(() => save(callback), 50);
          return req.session;
        };
      }
      res.json({ ok: true });
    });
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server!.once("listening", resolve);
      server!.once("error", reject);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing local test port");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      if (!server) return resolve();
      server.close(error => error ? reject(error) : resolve());
      server.closeIdleConnections();
    });
    if (pool) {
      try {
        await pool.query("DELETE FROM sessions WHERE sid = ANY($1::varchar[])", [[...sessionIds]]);
        await pool.query("DELETE FROM failed_login_attempts WHERE username = ANY($1::text[])", [userNames]);
        await pool.query("DELETE FROM system_users WHERE id = ANY($1::varchar[])", [userIds]);
      } finally { await pool.end(); }
    }
    vi.unstubAllEnvs();
  });

  async function account() {
    const id = randomUUID(), username = `session_fixture_${randomUUID()}`;
    userIds.push(id); userNames.push(username);
    await pool.query(`INSERT INTO system_users
      (id, username, password, email, full_name, role, is_active, created_at)
      VALUES ($1,$2,$3,'fixture@example.invalid','Session fixture','admin','true',now())`,
    [id, username, passwordHash]);
    return { id, username };
  }
  async function login(user: Awaited<ReturnType<typeof account>>) {
    const response = await fetch(baseUrl + "/__test/login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: user.username, password }),
    });
    expect(response.status).toBe(200);
    await response.json();
    const cookie = response.headers.getSetCookie().find(value => value.startsWith("connect.sid="))?.split(";")[0];
    if (!cookie) throw new Error("Missing signed session cookie");
    return cookie;
  }
  async function statuses(cookie: string) {
    const result: number[] = [];
    for (const path of ["/__test/private", "/__test/admin", "/__test/permission"]) {
      const response = await fetch(baseUrl + path, { headers: { Cookie: cookie } });
      result.push(response.status); await response.body?.cancel();
    }
    return result;
  }

  it("keeps an active account usable through all three authorization gates", async () => {
    const user = await account(), cookie = await login(user);
    expect(await statuses(cookie)).toEqual([200, 200, 200]);
  });

  it.each(["false", null, "TRUE"])("rejects an already issued cookie when is_active becomes %s", async active => {
    const user = await account(), cookie = await login(user);
    expect(await statuses(cookie)).toEqual([200, 200, 200]);
    await pool.query("UPDATE system_users SET is_active=$2 WHERE id=$1", [user.id, active]);
    expect(await statuses(cookie)).toEqual([401, 401, 401]);
  });

  it("does not revoke a different active account while one account is disabled", async () => {
    const first = await account(), second = await account();
    const firstCookie = await login(first), secondCookie = await login(second);
    await pool.query("UPDATE system_users SET is_active='false' WHERE id=$1", [first.id]);
    expect(await statuses(firstCookie)).toEqual([401, 401, 401]);
    expect(await statuses(secondCookie)).toEqual([200, 200, 200]);
  });

  it("requires a new login after a disabled session was rejected and the account is reactivated", async () => {
    const user = await account(), oldCookie = await login(user);
    await pool.query("UPDATE system_users SET is_active='false' WHERE id=$1", [user.id]);
    expect(await statuses(oldCookie)).toEqual([401, 401, 401]);
    await pool.query("UPDATE system_users SET is_active='true' WHERE id=$1", [user.id]);
    expect(await statuses(oldCookie)).toEqual([401, 401, 401]);
    expect(await statuses(await login(user))).toEqual([200, 200, 200]);
  });

  it("continues to reject deleted or permanently locked accounts", async () => {
    const deleted = await account(), locked = await account();
    const deletedCookie = await login(deleted), lockedCookie = await login(locked);
    await pool.query("DELETE FROM system_users WHERE id=$1", [deleted.id]);
    await pool.query("UPDATE system_users SET lock_permanent='true' WHERE id=$1", [locked.id]);
    expect(await statuses(deletedCookie)).toEqual([401, 401, 401]);
    expect(await statuses(lockedCookie)).toEqual([401, 401, 401]);
  });

  it("uses the updated role without revoking ordinary authenticated access", async () => {
    const user = await account(), cookie = await login(user);
    await pool.query("UPDATE system_users SET role='reception' WHERE id=$1", [user.id]);
    expect(await statuses(cookie)).toEqual([200, 403, 403]);
  });

  it.each([false, true])("keeps a pending second factor blocked at every authorization gate (delayed save: %s)", async delayed => {
    const user = await account(), cookie = await login(user);
    const pending = await fetch(baseUrl + "/__test/pending", { method: "POST", headers: { Cookie: cookie, "x-test-delayed-save": String(delayed) } });
    expect(pending.status).toBe(200);
    // Consume the response through its end. Cancelling at the headers races
    // the PostgreSQL session save and can test the old, pre-pending session.
    expect(await pending.json()).toEqual({ ok: true });
    expect(await statuses(cookie)).toEqual([401, 401, 401]);
  });
});
