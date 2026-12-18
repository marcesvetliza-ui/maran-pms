import express, { type Express } from "express";
import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { createApiRequestLogger } from "../apiRequestLog";

async function withApp(setup: (app: Express) => void, run: (origin: string, lines: string[]) => Promise<void>) {
  const lines: string[] = [];
  const app = express();
  app.use(express.json());
  app.use(createApiRequestLogger(line => lines.push(line)));
  setup(app);
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Missing test listener");
  try { await run(`http://127.0.0.1:${address.port}`, lines); }
  finally { await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }); }
}

describe("privacy of API request logs", () => {
  it("delivers enrollment data to the caller while logging only HTTP metadata", async () => {
    const enrollment = { secret: "FAKE_ENROLLMENT_SECRET", qrCodeDataUrl: "data:image/png;base64,FAKE_QR" };
    await withApp(app => {
      app.post("/api/auth/2fa/setup", (_req, res) => res.json(enrollment));
    }, async (origin, lines) => {
      const response = await fetch(origin + "/api/auth/2fa/setup?private=FAKE_QUERY", {
        method: "POST", headers: { authorization: "Bearer FAKE_AUTHORIZATION", cookie: "sid=FAKE_COOKIE", "content-type": "application/json" },
        body: JSON.stringify({ password: "FAKE_PASSWORD" }),
      });
      expect(await response.json()).toEqual(enrollment);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/^POST \/api\/auth\/2fa\/setup 200 in \d+ms$/);
      for (const value of Object.values(enrollment)) expect(lines.join("\n")).not.toContain(value);
      for (const value of ["FAKE_QUERY", "FAKE_AUTHORIZATION", "FAKE_COOKIE", "FAKE_PASSWORD"]) expect(lines.join("\n")).not.toContain(value);
    });
  });

  it("does not log recovery codes, nested credentials or business records", async () => {
    const body = { backupCodes: ["FAKE_RECOVERY_CODE"], credentials: { new_secret: "FAKE_SIGNING_KEY" }, guests: [{ name: "FAKE_PRIVATE_NAME" }] };
    await withApp(app => app.post("/api/auth/2fa/confirm", (_req, res) => res.status(201).json(body)), async (origin, lines) => {
      const response = await fetch(origin + "/api/auth/2fa/confirm", { method: "POST" });
      expect(response.status).toBe(201);
      expect(await response.json()).toEqual(body);
      expect(lines[0]).toMatch(/^POST \/api\/auth\/2fa\/confirm 201 in \d+ms$/);
      expect(lines.join("\n")).not.toMatch(/FAKE_|backupCodes|credentials|guests|::/);
    });
  });

  it("logs the registered route instead of a private path parameter", async () => {
    await withApp(app => app.get("/api/public/web-checkin/:token", (_req, res) => res.sendStatus(200)), async (origin, lines) => {
      await fetch(origin + "/api/public/web-checkin/FAKE_PRIVATE_TOKEN?code=FAKE_QUERY");
      expect(lines[0]).toMatch(/^GET \/api\/public\/web-checkin\/:token 200 in \d+ms$/);
      expect(lines.join("\n")).not.toContain("FAKE_");
    });
  });

  it("does not disclose expanded parameters of mounted router prefixes", async () => {
    await withApp(app => {
      const router = express.Router();
      router.get("/documents/:id", (_req, res) => res.json({ ok: true }));
      app.use("/api/clients/:privateToken", router);
    }, async (origin, lines) => {
      await fetch(origin + "/api/clients/FAKE_PRIVATE_TOKEN/documents/FAKE_PRIVATE_ID");
      expect(lines[0]).toMatch(/^GET \/documents\/:id 200 in \d+ms$/);
      expect(lines.join("\n")).not.toContain("FAKE_");
    });
  });

  it("uses a fixed label for unmatched API requests and omits non-API traffic", async () => {
    await withApp(app => app.get("/health", (_req, res) => res.json({ ok: true })), async (origin, lines) => {
      await fetch(origin + "/api/unknown/FAKE_TOKEN?secret=FAKE_QUERY");
      await fetch(origin + "/health");
      await fetch(origin + "/apiculture/FAKE_TOKEN");
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/^GET \/api\/\(unmatched\) 404 in \d+ms$/);
      expect(lines.join("\n")).not.toContain("FAKE_");
    });
  });

  it("does not replace res.json and excludes error response bodies", async () => {
    const originalJson = express.response.json;
    await withApp(app => app.get("/api/failure", (_req, res) => {
      expect(res.json).toBe(originalJson);
      res.status(500).json({ error: "FAKE_PRIVATE_ERROR_DETAIL" });
    }), async (origin, lines) => {
      const response = await fetch(origin + "/api/failure");
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: "FAKE_PRIVATE_ERROR_DETAIL" });
      expect(lines[0]).toMatch(/^GET \/api\/failure 500 in \d+ms$/);
      expect(lines.join("\n")).not.toContain("FAKE_");
    });
  });
});
