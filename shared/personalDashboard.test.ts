import { expect, it } from "vitest";
import {
  dashboardLayout,
  dashboardLayoutInput,
  dashboardCardAllowed,
} from "./personalDashboard";
import { NEWS, areaPermission } from "./internalNews";
const allowed = (keys: string[]) => (key: string) => keys.includes(key);
it("uses the real resource grants for both the catalogue and data access", () => {
  const can = allowed([
    "sidebar:/",
    "sidebar:/spa",
    NEWS.view,
    areaPermission("spa"),
  ]);
  expect(dashboardCardAllowed("spa", can)).toBe(true);
  expect(dashboardCardAllowed("arrivals", can)).toBe(false);
  expect(dashboardCardAllowed("news", allowed(["sidebar:/", NEWS.view]))).toBe(
    false,
  );
  expect(
    dashboardLayout(null, "spa", can)
      .cards.filter((c) => c.visible)
      .map((c) => c.id),
  ).toEqual(["news", "spa"]);
});
it("preserves order/hidden cards, strips revoked access and appends newly available cards", () => {
  const saved = {
    version: 1,
    cards: [
      { id: "rooms", visible: true },
      { id: "arrivals", visible: false },
    ],
  };
  const can = allowed(["sidebar:/", "sidebar:/check-in", "sidebar:/spa"]);
  const result = dashboardLayout(saved, "reception", can);
  expect(result.cards[0]).toEqual({ id: "arrivals", visible: false });
  expect(result.cards.some((c) => c.id === "rooms")).toBe(false);
  expect(result.cards.some((c) => c.id === "spa")).toBe(true);
  expect(dashboardLayout(result, "reception", can)).toEqual(result);
  expect(saved.cards[0].id).toBe("rooms");
});
it("allows an intentionally empty dashboard and rejects injected identities or duplicate cards", () => {
  const can = allowed(["sidebar:/", "sidebar:/spa"]);
  expect(
    dashboardLayout(
      { version: 1, cards: [{ id: "spa", visible: false }] },
      "spa",
      can,
    ).cards.every((c) => !c.visible),
  ).toBe(true);
  expect(
    dashboardLayoutInput.safeParse({ version: 1, cards: [], userId: "other" })
      .success,
  ).toBe(false);
  expect(
    dashboardLayoutInput.safeParse({
      version: 1,
      cards: [
        { id: "spa", visible: true },
        { id: "spa", visible: false },
      ],
    }).success,
  ).toBe(false);
  expect(
    dashboardLayoutInput.safeParse({
      version: 1,
      cards: [{ id: "arbitrary-endpoint", visible: true }],
    }).success,
  ).toBe(false);
});
