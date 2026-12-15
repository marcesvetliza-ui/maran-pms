import express from "express";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
const permit = (role: string, key: string) => role === "admin" || (role === "hotel" && key === "api:reviews:sector:hotel");
vi.mock("../permissions", () => ({ hasPermission: (role: string, key: string) => permit(role, key) }));
vi.mock("../auth", () => ({
  requireAuth: (req: any, res: any, next: any) => { const role = req.get("x-role"); if (!role) return res.sendStatus(401); req.user = { username: "Synthetic", role }; next(); },
  requirePermission: (key: string) => (req: any, res: any, next: any) => permit(req.user?.role, key) ? next() : res.sendStatus(403),
}));
vi.mock("../reviews/googleProvider", async original => ({ ...await original<typeof import("../reviews/googleProvider")>(),
  googleToken: vi.fn(), googleLocations: vi.fn(), googleReviews: vi.fn(),
}));
import { pool } from "../db";
import { ensureReviewsSchema } from "../reviews/schema";
import { registerReviewRoutes } from "../reviews/routes";
import { beginGoogleConnection, finishGoogleConnection, disconnectGoogle, selectGoogleLocation, googleReviewSnapshot } from "../reviews/googleService";
import { googleToken, googleLocations, googleReviews } from "../reviews/googleProvider";

const url = process.env.DATABASE_URL;
if (url && (!["localhost", "127.0.0.1"].includes(new URL(url).hostname) || !/test/i.test(new URL(url).pathname))) throw Error("Local disposable database required");
describe.skipIf(!url)("Google in received reviews and summary · local PostgreSQL and simulated Google", () => {
  let server: any, base: string, prefix: string, previous: any;
  const ids: string[] = [];
  const remote = (id: string, rating: number, comment = "Comentario") => ({ id, author: prefix + " " + id, rating, comment,
    createdAt: "2026-12-11T01:30:00Z", updatedAt: "2026-12-15T12:00:00Z", reply: "Respuesta ya publicada" });
  async function local(source: string, rating: number, extra: any = {}) {
    const id = randomUUID(); ids.push(id);
    await pool.query(`INSERT INTO guest_reviews(id,guest_id,guest_display_name,source,rating,review_date,content,area_ratings,nps,followup_status,survey_sector)
      VALUES($1,'unlinked',$2,$3,$4,'2026-12-10','Comentario local',$5::jsonb,$6,'new','hotel')`,
      [id, prefix + " local", source, rating, JSON.stringify(extra.areas || {}), extra.nps ?? null]);
    return id;
  }
  const request = async (path = "/api/reviews", extra = "", role = "admin") => {
    const response = await fetch(base + path + "?from=2026-12-10&to=2026-12-10&search=" + encodeURIComponent(prefix) + extra, { headers: { "x-role": role } });
    return { status: response.status, data: response.ok ? await response.json() : null };
  };
  beforeAll(async () => {
    await ensureReviewsSchema();
    previous = (await pool.query("SELECT * FROM google_review_connection WHERE id=1")).rows[0];
    const app = express(); app.use(express.json()); registerReviewRoutes(app);
    server = app.listen(0, "127.0.0.1"); await new Promise<void>(resolve => server.once("listening", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  beforeEach(async () => {
    prefix = "Unified " + randomUUID();
    vi.stubEnv("GOOGLE_BUSINESS_CLIENT_ID", "synthetic.apps.googleusercontent.com");
    vi.stubEnv("GOOGLE_BUSINESS_CLIENT_SECRET", "synthetic");
    vi.stubEnv("GOOGLE_BUSINESS_REDIRECT_URI", "https://example.invalid/api/reviews/google/callback");
    vi.stubEnv("GOOGLE_BUSINESS_ENCRYPTION_KEY", "synthetic-test-key-longer-than-thirty-two");
    await disconnectGoogle();
    vi.mocked(googleToken).mockReset().mockResolvedValue({ access_token: "synthetic", refresh_token: "synthetic" });
    vi.mocked(googleLocations).mockReset().mockResolvedValue({ locations: [{ name: "locations/1", title: "Synthetic hotel" }, { name: "locations/2", title: "Second synthetic hotel" }] });
    vi.mocked(googleReviews).mockReset().mockImplementation(async (_token, _account, _location, next) => next
      ? { reviews: [remote("b", 3)], totalReviewCount: 2 }
      : { reviews: [remote("a", 5)], nextPageToken: "second", totalReviewCount: 2 });
    const authorization = await beginGoogleConnection("synthetic-session");
    await finishGoogleConnection("synthetic-session", new URL(authorization.url).searchParams.get("state")!, "synthetic-code", "Synthetic");
    await selectGoogleLocation("accounts/1", "locations/1");
    vi.mocked(googleToken).mockClear();
    await local("direct", 4, { areas: { cleanliness: 4 }, nps: 0 });
    await local("survey", 2);
    await local("google", 5);
  });
  afterEach(async () => {
    await disconnectGoogle();
    if (ids.length) await pool.query("DELETE FROM guest_reviews WHERE id=ANY($1::text[])", [ids.splice(0)]);
    vi.unstubAllEnvs(); vi.restoreAllMocks();
  });
  afterAll(async () => {
    if (server) await new Promise<void>(resolve => server.close(resolve));
    if (previous) await pool.query(`UPDATE google_review_connection SET version=$1,refresh_encrypted=$2,account_name=$3,location_name=$4,location_title=$5,connected_by=$6,connected_at=$7,last_checked_at=$8 WHERE id=1`,
      [previous.version, previous.refresh_encrypted, previous.account_name, previous.location_name, previous.location_title, previous.connected_by, previous.connected_at, previous.last_checked_at]);
    await pool.end();
  });
  it("shares one complete download between inbox and summary, counts stars once, and preserves NPS, areas and stored records", async () => {
    const before = (await pool.query("SELECT count(*)::int AS n FROM guest_reviews WHERE id=ANY($1::text[])", [ids])).rows[0].n;
    const [list, summary] = await Promise.all([request(), request("/api/reviews/analytics")]);
    expect(list.status).toBe(200); expect(list.data.total).toBe(4);
    expect(list.data.items.filter((r: any) => r.external)).toHaveLength(2);
    expect(list.data.google).toMatchObject({ state: "included", count: 2, manualGoogleSeparate: true });
    expect(summary.data).toMatchObject({ count: 4, average: 3.5, pending: 2, npsCount: 1, nps: -100, areas: { cleanliness: { average: 4, count: 1 } }, sectors: { hotel: { count: 4 } } });
    expect(googleReviews).toHaveBeenCalledTimes(2); expect(googleToken).toHaveBeenCalledTimes(1);
    expect((await pool.query("SELECT count(*)::int AS n FROM guest_reviews WHERE id=ANY($1::text[])", [ids])).rows[0].n).toBe(before);
    expect((await request("/api/reviews", "&source=google")).data.total).toBe(1);
    expect((await request("/api/reviews", "&source=google_live")).data.total).toBe(2);
  });
  it("applies Argentina publication dates, search, stars and local-only filters consistently", async () => {
    expect((await request("/api/reviews", "&source=google_live&rating=5")).data.total).toBe(1);
    expect((await request("/api/reviews/analytics", "&source=google_live&rating=5")).data).toMatchObject({ count: 1, average: 5, pending: 0, npsCount: 0 });
    for (const filter of ["source=survey", "sector=spa", "area=cleanliness", "status=new", "dateField=stay", "surveyKind=personal"]) {
      const result = await request("/api/reviews", "&" + filter);
      expect(result.status).toBe(200); expect(result.data.items.some((r: any) => r.external)).toBe(false);
    }
  });
  it("paginates the combined order without skipping or repeating local or remote opinions", async () => {
    for (let i = 0; i < 52; i++) await local("direct", 4);
    const first = await request(), second = await request("/api/reviews", "&page=2");
    expect(first.data.total).toBe(56); expect(first.data.items).toHaveLength(50); expect(second.data.items).toHaveLength(6);
    expect(new Set([...first.data.items, ...second.data.items].map(r => r.id)).size).toBe(56);
  });
  it("does not expose Google to sector-only roles or request Google for survey-only lists", async () => {
    const scoped = await request("/api/reviews", "", "hotel");
    expect(scoped.status).toBe(200); expect(scoped.data.total).toBe(3); expect(scoped.data.google).toBeUndefined();
    await request("/api/reviews", "&source=survey"); await request("/api/reviews/analytics", "&source=survey");
    expect(googleReviews).not.toHaveBeenCalled();
    expect((await request("/api/reviews", "", "denied")).status).toBe(403);
  });
  it("reports incomplete totals clearly if Google fails and retains local data and manual Google history", async () => {
    vi.mocked(googleReviews).mockRejectedValue(new Error("private-upstream-secret"));
    const result = await request(), summary = await request("/api/reviews/analytics");
    expect(result.data.total).toBe(2); expect(result.data.google.state).toBe("error");
    expect(summary.data).toMatchObject({ count: 2, google: { state: "error" } });
    expect(JSON.stringify(result.data)).not.toContain("private-upstream-secret");
    expect(googleReviews).toHaveBeenCalledTimes(1);
  });
  it("does not report a partial or cyclic Google download as complete", async () => {
    vi.mocked(googleReviews).mockResolvedValue({ reviews: [remote("a", 5)], nextPageToken: "repeated", totalReviewCount: 2 });
    const result = await request(); expect(result.data.google.state).toBe("error"); expect(result.data.total).toBe(2);
    expect(googleReviews).toHaveBeenCalledTimes(2);
  });
  it("rechaza un total incompleto y conserva una sola versión de cada ID de Google", async () => {
    vi.mocked(googleReviews).mockResolvedValueOnce({ reviews: [remote("only", 5)], totalReviewCount: 3 });
    expect((await request()).data.google.state).toBe("error");
    await selectGoogleLocation("accounts/1", "locations/1");
    vi.mocked(googleReviews).mockImplementation(async (_token, _account, _location, next) => next
      ? { reviews: [{ ...remote("same", 1), updatedAt: "2026-12-16T12:00:00Z" }], totalReviewCount: 1 }
      : { reviews: [remote("same", 5)], totalReviewCount: 1, nextPageToken: "next" });
    const result = await request();
    expect(result.data.google).toMatchObject({ state: "included", count: 1 });
    expect(result.data.total).toBe(3);
    expect(result.data.items.find((r: any) => r.external).rating).toBe(1);
  });
  it("invalidates the in-memory data when selecting another profile or disconnecting", async () => {
    expect((await request()).data.total).toBe(4);
    await selectGoogleLocation("accounts/1", "locations/2");
    vi.mocked(googleReviews).mockResolvedValue({ reviews: [remote("other", 1)], totalReviewCount: 1 });
    const changed = await request(); expect(changed.data.items.some((r: any) => r.id === "google:a")).toBe(false);
    expect(changed.data.total).toBe(3);
    await disconnectGoogle(); const disconnected = await request();
    expect(disconnected.data.items.some((r: any) => r.external)).toBe(false); expect(disconnected.data.total).toBe(3);
  });
  it("does not return an in-flight old profile after a concurrent disconnect", async () => {
    let finish!: (value: any) => void;
    vi.mocked(googleReviews).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = googleReviewSnapshot();
    await vi.waitFor(() => expect(googleReviews).toHaveBeenCalledTimes(1));
    await disconnectGoogle(); finish({ reviews: [remote("old", 5)], totalReviewCount: 1 });
    expect((await pending).state).toBe("error"); expect((await googleReviewSnapshot()).state).toBe("not_connected");
  });
});
