import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("../db", () => ({ pool: { query: mocks.query }, db: {}, withDatabaseTransaction: vi.fn() }));
vi.mock("../db-storage", () => ({ storage: {} }));
vi.mock("../nightlyPricingGuard", () => ({ withReservationFinancialLocks: vi.fn() }));
import { encryptPaymentSecret, MercadoPagoTestClient } from "../onlinePayments/provider";
import { inspectPaymentAccount } from "../onlinePayments/service";
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); mocks.query.mockReset(); });

function fixture() {
  vi.stubEnv("ONLINE_PAYMENTS_ENCRYPTION_KEY", "synthetic-account-check-".repeat(3));
  const id = randomUUID();
  mocks.query.mockResolvedValue({ rows: [{ id, collector_id: "123", token_encrypted: encryptPaymentSecret("TEST-private-synthetic", `${id}:token`) }] });
  return vi.spyOn(MercadoPagoTestClient.prototype, "call").mockResolvedValue({ id: 123, site_id: "MLA", tags: [], email: "private@example.invalid" });
}
it("only reads the saved credential and provider identity, without creating preferences or posting money", async () => {
  const call = fixture();
  const result = await inspectPaymentAccount();
  expect(result).toMatchObject({ collectorId: "123", siteId: "MLA", testUser: false, credentialKind: "test" });
  expect(JSON.stringify(result)).not.toContain("private");
  expect(call.mock.calls).toEqual([["/users/me"]]);
  expect(mocks.query.mock.calls).toEqual([["SELECT * FROM online_payment_configs WHERE enabled", []]]);
});
it("rejects a different collector without updating saved settings or links", async () => {
  const call = fixture();
  call.mockResolvedValue({ id: 999, site_id: "MLA", tags: [] });
  await expect(inspectPaymentAccount()).rejects.toThrow("otra cuenta receptora");
  expect(mocks.query).toHaveBeenCalledTimes(1);
  expect(call.mock.calls).toEqual([["/users/me"]]);
});
it("does not call the provider when no account has been configured", async () => {
  const call = fixture();
  mocks.query.mockResolvedValue({ rows: [] });
  await expect(inspectPaymentAccount()).rejects.toThrow("Todavía no hay credenciales");
  expect(call).not.toHaveBeenCalled();
});
