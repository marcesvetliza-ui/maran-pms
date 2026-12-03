import { afterEach, describe, expect, it, vi } from "vitest";
import { initAppEnv, resetAppEnvForTests } from "../app-env";

vi.mock("../db", () => ({
  db: { execute: vi.fn(async () => ({ rows: [] })) },
  withDatabaseTransaction: vi.fn(),
}));
import { isKnownUserRole, listRoleOptions } from "../userRoles";

afterEach(() => {
  resetAppEnvForTests();
  initAppEnv({ APP_ENV: "test", NODE_ENV: "test" });
});

describe("current role catalog with Xenia external access", () => {
  it("retains the limited external role in a pilot without treating it as a custom role", async () => {
    resetAppEnvForTests();
    initAppEnv({ APP_ENV: "pilot", NODE_ENV: "production" });
    expect(await isKnownUserRole("piloto_externo")).toBe(true);
    expect(await listRoleOptions()).toContainEqual({
      id: "piloto_externo", name: "Piloto Externo (acceso limitado)", custom: false,
    });
  });

  it("does not offer or authorize a pilot-only role in production", async () => {
    resetAppEnvForTests();
    initAppEnv({ APP_ENV: "production", NODE_ENV: "production" });
    expect(await isKnownUserRole("piloto_externo")).toBe(false);
    expect((await listRoleOptions()).some(role => role.id === "piloto_externo")).toBe(false);
    expect(await isKnownUserRole("reception")).toBe(true);
  });
});
