import express from "express";
import session from "express-session";
import type { Server } from "node:http";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
vi.mock("../auth", () => ({
  requireAuth: (req: any, res: any, next: any) => {
    if (!req.headers["x-role"]) return res.sendStatus(401);
    req.user = { username: "fixture", role: req.headers["x-role"] };
    next();
  },
  requirePermission: (key: string) => (req: any, res: any, next: any) => {
    if (
      req.user.role === "admin" ||
      (req.user.role === "reception" && key === "sidebar:/reviews")
    )
      return next();
    res.sendStatus(403);
  },
}));
vi.mock("../reviews/googleProvider", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("../reviews/googleProvider")>();
  return {
    ...original,
    googleToken: vi.fn(),
    googleAccounts: vi.fn(),
    googleLocations: vi.fn(),
    googleReviews: vi.fn(),
  };
});
import { pool } from "../db";
import { registerGoogleReviewRoutes } from "../reviews/googleRoutes";
import {
  ensureGoogleReviewsSchema,
  beginGoogleConnection,
  finishGoogleConnection,
  disconnectGoogle,
  selectGoogleLocation,
  listGoogleReviews,
} from "../reviews/googleService";
import {
  googleToken,
  googleLocations,
  googleReviews,
  googleBusinessScope,
} from "../reviews/googleProvider";
const suite = process.env.DATABASE_URL ? describe : describe.skip;
suite("Google connection with PostgreSQL and HTTP", () => {
  let server: Server, base: string, previous: any;
  beforeAll(async () => {
    await ensureGoogleReviewsSchema();
    await ensureGoogleReviewsSchema();
    previous = (
      await pool.query("SELECT * FROM google_review_connection WHERE id=1")
    ).rows[0];
    const app = express();
    app.use(express.json());
    app.use(
      session({
        secret: "test-session-key-with-32-characters",
        resave: false,
        saveUninitialized: true,
      }),
    );
    registerGoogleReviewRoutes(app);
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((r) => server.once("listening", r));
    base = `http://127.0.0.1:${(server.address() as any).port}`;
  });
  beforeEach(async () => {
    vi.stubEnv(
      "GOOGLE_BUSINESS_CLIENT_ID",
      "fixture.apps.googleusercontent.com",
    );
    vi.stubEnv("GOOGLE_BUSINESS_CLIENT_SECRET", "fixture-secret");
    vi.stubEnv(
      "GOOGLE_BUSINESS_REDIRECT_URI",
      "https://example.invalid/api/reviews/google/callback",
    );
    vi.stubEnv(
      "GOOGLE_BUSINESS_ENCRYPTION_KEY",
      "fixture-google-key-with-at-least-32-characters",
    );
    await disconnectGoogle();
    vi.mocked(googleToken).mockResolvedValue({
      access_token: "access",
      refresh_token: "refresh",
      scope: googleBusinessScope,
    });
    vi.mocked(googleLocations).mockResolvedValue({
      locations: [{ name: "locations/456", title: "Fixture hotel" }],
    });
    vi.mocked(googleReviews).mockResolvedValue({
      reviews: [],
      totalReviewCount: 0,
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });
  afterAll(async () => {
    await disconnectGoogle();
    if (previous)
      await pool.query(
        "UPDATE google_review_connection SET version=$1,refresh_encrypted=$2,account_name=$3,location_name=$4,location_title=$5,connected_by=$6,connected_at=$7,last_checked_at=$8 WHERE id=1",
        [
          previous.version,
          previous.refresh_encrypted,
          previous.account_name,
          previous.location_name,
          previous.location_title,
          previous.connected_by,
          previous.connected_at,
          previous.last_checked_at,
        ],
      );
    await new Promise<void>((r) => server.close(() => r()));
  });
  const stateOf = (data: { url: string }) =>
    new URL(data.url).searchParams.get("state")!;
  async function connect() {
    const s = stateOf(await beginGoogleConnection("session"));
    await finishGoogleConnection("session", s, "code", "fixture");
  }
  async function http(
    path: string,
    role?: string,
    body?: object,
    header = true,
    cookie?: string,
  ) {
    return fetch(`${base}/api/reviews/google/${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        ...(role ? { "x-role": role } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(header ? { "X-Maran-Google": "1" } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "manual",
    });
  }
  it("protects credentials, account selection and sector-only users", async () => {
    expect((await http("status")).status).toBe(401);
    expect((await http("status", "restaurant")).status).toBe(403);
    expect((await http("status", "reception")).status).toBe(200);
    expect((await http("connect", "reception", {})).status).toBe(403);
    expect((await http("connect", "admin", {}, false)).status).toBe(403);
    const r = await http("status", "admin");
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(await r.json()).toMatchObject({ ready: true, connected: false });
  });
  it("binds OAuth states to a session, expiry and single use", async () => {
    const state = stateOf(await beginGoogleConnection("session"));
    await expect(
      finishGoogleConnection("another-session", state, "code", "fixture"),
    ).rejects.toThrow(/sesión/);
    expect(googleToken).not.toHaveBeenCalled();
    await finishGoogleConnection("session", state, "code", "fixture");
    await expect(
      finishGoogleConnection("session", state, "code", "fixture"),
    ).rejects.toThrow(/sesión/);
    const stored = (
      await pool.query(
        "SELECT refresh_encrypted FROM google_review_connection WHERE id=1",
      )
    ).rows[0].refresh_encrypted;
    expect(stored).not.toContain("refresh");
    const expired = stateOf(await beginGoogleConnection("session"));
    await pool.query(
      "UPDATE google_review_oauth_states SET expires_at=now()-interval '1 minute'",
    );
    await expect(
      finishGoogleConnection("session", expired, "code", "fixture"),
    ).rejects.toThrow(/venció/);
  });
  it("disconnect invalidates outstanding OAuth states", async () => {
    const state = stateOf(await beginGoogleConnection("session"));
    await disconnectGoogle();
    await expect(
      finishGoogleConnection("session", state, "code", "fixture"),
    ).rejects.toThrow();
    expect(googleToken).not.toHaveBeenCalled();
  });
  it("an in-flight callback cannot reconnect after disconnect", async () => {
    const state = stateOf(await beginGoogleConnection("session"));
    let complete!: (value: any) => void;
    vi.mocked(googleToken).mockImplementationOnce(
      () =>
        new Promise((r) => {
          complete = r;
        }),
    );
    const finishing = finishGoogleConnection(
      "session",
      state,
      "code",
      "fixture",
    );
    await vi.waitFor(() => expect(complete).toBeTypeOf("function"));
    await disconnectGoogle();
    complete({ access_token: "a", refresh_token: "r" });
    await expect(finishing).rejects.toThrow(/cambió/);
    expect(
      (
        await pool.query(
          "SELECT refresh_encrypted FROM google_review_connection WHERE id=1",
        )
      ).rows[0].refresh_encrypted,
    ).toBeNull();
  });
  it("requires a permanent token and does not accept a profile absent from the account", async () => {
    const state = stateOf(await beginGoogleConnection("session"));
    vi.mocked(googleToken).mockResolvedValueOnce({ access_token: "access" });
    await expect(
      finishGoogleConnection("session", state, "code", "fixture"),
    ).rejects.toThrow(/permanente/);
    await connect();
    await expect(
      selectGoogleLocation("accounts/123", "locations/999"),
    ).rejects.toThrow(/no está disponible/);
  });
  it("validates the chosen Google page and does not store Google's review text", async () => {
    await connect();
    vi.mocked(googleLocations).mockResolvedValueOnce({
      locations: [{ name: "locations/456", title: "Verified title" }],
    });
    await selectGoogleLocation("accounts/123", "locations/456", "next");
    expect(googleLocations).toHaveBeenLastCalledWith(
      "access",
      "accounts/123",
      "next",
    );
    const before = (await pool.query("SELECT count(*) FROM guest_reviews"))
      .rows[0].count;
    const result = await listGoogleReviews("page");
    expect(result.location.title).toBe("Verified title");
    expect(googleReviews).toHaveBeenCalledWith(
      "access",
      "accounts/123",
      "locations/456",
      "page",
    );
    expect(
      (await pool.query("SELECT count(*) FROM guest_reviews")).rows[0].count,
    ).toBe(before);
    const status = await (await http("status", "admin")).json();
    expect(JSON.stringify(status)).not.toMatch(
      /access_token|refresh|encrypted|client_secret/,
    );
    expect(status.lastCheckedAt).toBeTruthy();
  });
  it("HTTP callback redirects to a fixed URL, not caller-controlled destinations", async () => {
    const begin = await http("connect", "admin", {});
    const cookie = begin.headers.get("set-cookie")!.split(";")[0];
    const state = stateOf(await begin.json());
    const callback = await http(
      `callback?state=${state}&code=code&return=https://evil.invalid`,
      "admin",
      undefined,
      true,
      cookie,
    );
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toBe("/reviews?google=connected");
    expect(callback.headers.get("referrer-policy")).toBe("no-referrer");
    const replay = await http(
      `callback?state=${state}&code=code`,
      "admin",
      undefined,
      true,
      cookie,
    );
    expect(replay.headers.get("location")).toBe(
      "/reviews?google=authorization_failed",
    );
  });
});
