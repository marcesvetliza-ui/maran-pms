import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  redactGoogleReviewEvent,
  isGoogleReviewBreadcrumb,
} from "../reviews/googlePrivacy";
import {
  encryptGoogleToken,
  decryptGoogleToken,
  googleConfiguration,
  googleAuthorization,
  googleBusinessScope,
  googleAccounts,
  googleLocations,
  googleReviews,
  googleToken,
} from "../reviews/googleProvider";

beforeEach(() => {
  vi.stubEnv("GOOGLE_BUSINESS_CLIENT_ID", "client.apps.googleusercontent.com");
  vi.stubEnv("GOOGLE_BUSINESS_CLIENT_SECRET", "server-only-secret");
  vi.stubEnv(
    "GOOGLE_BUSINESS_REDIRECT_URI",
    "https://example.invalid/api/reviews/google/callback",
  );
  vi.stubEnv(
    "GOOGLE_BUSINESS_ENCRYPTION_KEY",
    "fixture-only-key-with-at-least-32-characters",
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
const response = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
describe("Google Business Profile read-only provider", () => {
  it("removes OAuth codes, headers and bodies from telemetry while preserving unrelated events", () => {
    const event = {
      request: {
        url: "https://example.invalid/api/reviews/google/callback?code=private&state=secret",
        data: "private",
        headers: { Cookie: "private" },
      },
    };
    expect(redactGoogleReviewEvent(event).request).toEqual({
      url: "https://example.invalid/api/reviews/google/callback",
    });
    const other = {
      request: { url: "https://example.invalid/api/health", data: "keep" },
    };
    expect(redactGoogleReviewEvent(other)).toBe(other);
    expect(other.request.data).toBe("keep");
    expect(
      isGoogleReviewBreadcrumb({ url: "https://oauth2.googleapis.com/token" }),
    ).toBe(true);
    expect(
      isGoogleReviewBreadcrumb({ url: "/api/reviews/google/opinions" }),
    ).toBe(true);
    expect(isGoogleReviewBreadcrumb({ url: "/api/health" })).toBe(false);
    for (const path of ["/api/reviews?search=private", "/api/reviews/analytics?search=private"]) {
      expect(isGoogleReviewBreadcrumb({ url: path })).toBe(true);
      expect(redactGoogleReviewEvent({ request: { url: path, data: "private", headers: { Cookie: "private" } } }).request)
        .toEqual({ url: path.split("?")[0] });
    }
  });
  it("encrypts tokens with randomized authenticated envelopes bound to their purpose", () => {
    const first = encryptGoogleToken("private-refresh", "connection:1");
    expect(first).not.toContain("private-refresh");
    expect(first).not.toEqual(
      encryptGoogleToken("private-refresh", "connection:1"),
    );
    expect(decryptGoogleToken(first, "connection:1")).toBe("private-refresh");
    expect(() => decryptGoogleToken(first, "another-state")).toThrow(
      /almacenamiento/,
    );
    const parts = first.split(".");
    const bytes = Buffer.from(parts[3], "base64");
    bytes[0] ^= 1;
    parts[3] = bytes.toString("base64");
    expect(() => decryptGoogleToken(parts.join("."), "connection:1")).toThrow();
  });
  it("fails closed without secure configuration and rejects unsafe callback URLs", () => {
    vi.stubEnv("GOOGLE_BUSINESS_CLIENT_SECRET", "");
    expect(() => googleConfiguration()).toThrow();
    vi.stubEnv("GOOGLE_BUSINESS_CLIENT_SECRET", "secret");
    for (const url of [
      "http://example.invalid/api/reviews/google/callback",
      "https://example.invalid/other",
      "https://user:pass@example.invalid/api/reviews/google/callback",
      "https://example.invalid/api/reviews/google/callback?return=evil",
    ]) {
      vi.stubEnv("GOOGLE_BUSINESS_REDIRECT_URI", url);
      expect(() => googleConfiguration()).toThrow();
    }
    vi.stubEnv("GOOGLE_BUSINESS_ENCRYPTION_KEY", "short");
    expect(() => encryptGoogleToken("x", "x")).toThrow(/seguro/);
  });
  it("uses offline OAuth with PKCE and the explicit Business Profile scope", () => {
    const url = new URL(googleAuthorization("state", "verifier"));
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("scope")).toBe(googleBusinessScope);
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("state")).toBe("state");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).not.toBe("verifier");
    expect(url.toString()).not.toContain("server-only-secret");
  });
  it("exchanges codes only at the fixed token endpoint, without redirects", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        response({
          access_token: "access",
          refresh_token: "refresh",
          scope: googleBusinessScope,
        }),
      );
    vi.stubGlobal("fetch", fetcher);
    expect(
      await googleToken({ code: "one-time-code", verifier: "verifier" }),
    ).toMatchObject({ refresh_token: "refresh" });
    const [url, init] = fetcher.mock.calls[0];
    expect(url.toString()).toBe("https://oauth2.googleapis.com/token");
    expect(init.redirect).toBe("error");
    expect(init.body.get("code_verifier")).toBe("verifier");
    expect(init.body.get("client_secret")).toBe("server-only-secret");
  });
  it("rejects an authorization that omitted the requested scope", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          response({ access_token: "access", scope: "openid" }),
        ),
    );
    await expect(googleToken({ refreshToken: "refresh" })).rejects.toThrow(
      /permiso/,
    );
  });
  it("paginates accounts and locations using validated resource names", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        response({
          accounts: [{ name: "accounts/123", accountName: "Hotel" }],
          nextPageToken: "account-next",
        }),
      )
      .mockResolvedValueOnce(
        response({
          locations: [{ name: "locations/456", title: "Hotel" }],
          nextPageToken: "location-next",
        }),
      );
    vi.stubGlobal("fetch", fetcher);
    expect((await googleAccounts("token", "a&other=x")).nextPageToken).toBe(
      "account-next",
    );
    expect(
      (await googleLocations("token", "accounts/123", "page")).locations[0]
        .name,
    ).toBe("locations/456");
    expect(fetcher.mock.calls[0][0].searchParams.get("pageToken")).toBe(
      "a&other=x",
    );
    expect(fetcher.mock.calls[1][0].searchParams.get("readMask")).toBe(
      "name,title,storeCode",
    );
    await expect(
      googleLocations("token", "accounts/../evil"),
    ).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("keeps Google rating, original timestamps, empty comments and published replies", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        response({
          reviews: [
            {
              reviewId: "r1",
              reviewer: { displayName: "Public name" },
              starRating: "FOUR",
              createTime: "2026-12-11T12:00:00Z",
              updateTime: "2026-12-11T13:00:00Z",
              reviewReply: { comment: "Thank you" },
            },
          ],
          totalReviewCount: 80,
          averageRating: 4.3,
          nextPageToken: "next",
        }),
      );
    vi.stubGlobal("fetch", fetcher);
    const page = await googleReviews(
      "token",
      "accounts/123",
      "locations/456",
      "n&x=1",
    );
    expect(page).toMatchObject({
      totalReviewCount: 80,
      nextPageToken: "next",
      reviews: [
        {
          id: "r1",
          author: "Public name",
          rating: 4,
          comment: "",
          reply: "Thank you",
          createdAt: "2026-12-11T12:00:00Z",
        },
      ],
    });
    const [url, init] = fetcher.mock.calls[0];
    expect(url.pathname).toBe("/v4/accounts/123/locations/456/reviews");
    expect(url.searchParams.get("pageToken")).toBe("n&x=1");
    expect(init.method).toBe("GET");
    expect(init.headers.Authorization).toBe("Bearer token");
  });
  it("does not fabricate ratings from unspecified or malformed provider responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          response({
            reviews: [{ reviewId: "r", starRating: "STAR_RATING_UNSPECIFIED" }],
          }),
        ),
    );
    await expect(
      googleReviews("t", "accounts/1", "locations/2"),
    ).rejects.toThrow(/validar/);
  });
  it.each([
    [401, /autorizar/],
    [403, /API/],
    [429, /límite/],
    [500, /consulta/],
  ])("returns a safe actionable error for HTTP %s", async (code, message) => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          response(
            { error: "sensitive upstream detail private-refresh" },
            code as number,
          ),
        ),
    );
    await expect(googleAccounts("t")).rejects.toThrow(message as RegExp);
    try {
      await googleAccounts("t");
    } catch (e) {
      expect(String(e)).not.toContain("private-refresh");
    }
  });
  it("handles expired refresh grants without exposing the token", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(response({ error: "invalid_grant" }, 400)),
    );
    await expect(
      googleToken({ refreshToken: "private-refresh" }),
    ).rejects.toThrow(/Volvé a conectar/);
  });
});
