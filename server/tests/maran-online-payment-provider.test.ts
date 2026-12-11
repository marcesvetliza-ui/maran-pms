import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { onlinePaymentsAvailable } from "../onlinePayments/runtime";
import {
  decryptPaymentSecret,
  encryptPaymentSecret,
  MercadoPagoClient,
  paymentCents,
  verifiedCheckoutUrl,
  verifyPaymentSignature,
} from "../onlinePayments/provider";
afterEach(() => vi.unstubAllEnvs());
describe("Maran Mercado Pago production boundary", () => {
  it("distinguishes an unauthorized payment search from invalid credentials", async () => {
    const transport = vi.fn(async () => new Response("", { status: 403 }));
    const api = new MercadoPagoClient("APP_USR-synthetic", transport);
    await expect(
      api.call("/v1/payments/search?external_reference=synthetic"),
    ).rejects.toThrow("no autorizó la búsqueda");
    await expect(api.call("/merchant_orders/123")).rejects.toMatchObject({
      providerStatus: 403,
    });
    await expect(api.call("/v1/payments/123")).rejects.toThrow(
      "permisos de la aplicación",
    );
    transport.mockImplementation(async () => new Response("", { status: 401 }));
    await expect(api.call("/users/me")).rejects.toThrow(
      "rechazó las credenciales",
    );
  });
  it("authenticates signatures and rejects tampering, duplicated query/header values and replayed timestamps", () => {
    const secret = "synthetic-signing-secret",
      ts = "1796673600",
      now = Number(ts) * 1000,
      id = "123456",
      request = "request-123";
    const hash = createHmac("sha256", secret)
      .update(`id:${id};request-id:${request};ts:${ts};`)
      .digest("hex");
    const signature = `ts=${ts},v1=${hash}`;
    expect(verifyPaymentSignature(signature, request, id, secret, now)).toBe(
      true,
    );
    expect(
      verifyPaymentSignature(signature, request, "123457", secret, now),
    ).toBe(false);
    expect(
      verifyPaymentSignature(signature, request, [id, id], secret, now),
    ).toBe(false);
    expect(
      verifyPaymentSignature(signature + ",ts=" + ts, request, id, secret, now),
    ).toBe(false);
    expect(
      verifyPaymentSignature(signature, request, id, secret, now + 301000),
    ).toBe(false);
    expect(verifyPaymentSignature(undefined, request, id, secret, now)).toBe(
      false,
    );
  });
  it("binds encrypted credentials to their configuration and purpose", () => {
    vi.stubEnv("ONLINE_PAYMENTS_ENCRYPTION_KEY", "synthetic-".repeat(8));
    const value = encryptPaymentSecret(
      "TEST-secret-never-returned",
      "one:token",
    );
    expect(value).not.toContain("TEST-secret");
    expect(decryptPaymentSecret(value, "one:token")).toBe(
      "TEST-secret-never-returned",
    );
    expect(() => decryptPaymentSecret(value, "two:token")).toThrow();
    expect(() => decryptPaymentSecret(value, "one:signature")).toThrow();
  });
  it.each(["0", "-1", "1.001", "1e5", "Infinity", "100000000.00"])(
    "rejects an invalid money amount %s",
    (value) => expect(paymentCents(value)).toBeNull(),
  );
  it("preserves centavos and does not accept arbitrary API destinations or retry uncertain writes", async () => {
    expect(paymentCents("1234.56")).toBe(123456);
    const transport = vi.fn().mockRejectedValue(new Error("lost response"));
    const client = new MercadoPagoClient("TEST-synthetic", transport);
    await expect(
      client.call("/checkout/preferences", "POST", {}, "same-id"),
    ).rejects.toThrow("No se confirmó");
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls[0][0]).toBe(
      "https://api.mercadopago.com/checkout/preferences",
    );
    expect(transport.mock.calls[0][1]).toMatchObject({
      redirect: "error",
      headers: expect.objectContaining({ "X-Idempotency-Key": "same-id" }),
    });
    await expect(client.call("https://evil.invalid")).rejects.toThrow();
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["APP_USR-real-synthetic", [], "MLA", true],
    ["TEST-synthetic", [], "MLA", false],
    ["APP_USR-virtual-synthetic", ["test_user"], "MLA", false],
    ["APP_USR-real-synthetic", [], "MLB", false],
    ["APP_USR-real-synthetic", null, "MLA", false],
  ])(
    "accepts only an explicitly verified real Argentine wallet %j",
    async (token, tags, site, valid) => {
      const transport = vi.fn().mockResolvedValue(
        Response.json({
          id: 123,
          site_id: site,
          tags,
          email: "private@example.invalid",
          access_token: token,
        }),
      );
      const client = new MercadoPagoClient(token as string, transport);
      if (valid) {
        expect(await client.inspectAccount()).toEqual({
          collectorId: "123",
          siteId: "MLA",
          testUser: false,
          credentialKind: "live",
        });
      } else
        await expect(client.inspectAccount()).rejects.toThrow("cuenta real");
    },
  );
  it.each([false, undefined, null, "true", 1])(
    "never treats a virtual or missing live_mode as real: %j",
    async (value) => {
      const transport = vi.fn();
      expect(
        await new MercadoPagoClient(
          "APP_USR-real-synthetic",
          transport,
        ).paymentIsProduction(value, "123"),
      ).toBe(false);
      expect(transport).not.toHaveBeenCalled();
    },
  );
  it("rechecks the original wallet identity and rejects test or different receivers", async () => {
    const transport = vi
      .fn()
      .mockImplementation(async () =>
        Response.json({ id: 123, site_id: "MLA", tags: [] }),
      );
    const client = new MercadoPagoClient("APP_USR-real-synthetic", transport);
    expect(await client.paymentIsProduction(true, "123")).toBe(true);
    expect(await client.paymentIsProduction(true, "999")).toBe(false);
    transport.mockResolvedValue(
      Response.json({ id: 123, site_id: "MLA", tags: ["test_user"] }),
    );
    expect(await client.paymentIsProduction(true, "123")).toBe(false);
    transport.mockRejectedValue(Error("unavailable"));
    await expect(client.paymentIsProduction(true, "123")).rejects.toMatchObject(
      { status: 503 },
    );
  });
  it("does not make a real network request from the local test runtime", async () => {
    vi.stubEnv("NODE_ENV", "test");
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    try {
      await expect(
        new MercadoPagoClient("APP_USR-real-synthetic").call("/users/me"),
      ).rejects.toThrow("pruebas locales");
      expect(spy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("uses only the exact HTTPS checkout preference", () => {
    expect(
      verifiedCheckoutUrl(
        "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=123-pref&other=x",
        "123-pref",
      ),
    ).toBe(
      "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=123-pref",
    );
    for (const value of [
      "https://sandbox.mercadopago.com.ar/checkout/v1/redirect?pref_id=123-pref",
      "https://evil.invalid/?pref_id=123-pref",
      "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=other",
      "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=123-pref&pref_id=123-pref",
    ]) {
      expect(() => verifiedCheckoutUrl(value, "123-pref")).toThrow();
    }
  });
  it("keeps the real-money API and transport disabled in the explicit Xenia pilot", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_ENV", "pilot");
    expect(onlinePaymentsAvailable()).toBe(false);
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    try {
      await expect(
        new MercadoPagoClient("APP_USR-real-synthetic").call("/users/me"),
      ).rejects.toThrow("deshabilitada");
      expect(spy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
