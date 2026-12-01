import { describe, expect, it } from "vitest";
import { checkoutReversalWindow } from "./checkoutReversalPolicy";

describe("checkout reversal window", () => {
  const stay = {
    checkInDate: "2026-11-30",
    checkOutDate: "2026-12-01",
    today: "2026-12-01",
  };
  it("permits correcting yesterday's departure on the original departure date", () => {
    expect(
      checkoutReversalWindow({ ...stay, departureDate: "2026-11-30" }),
    ).toBe("active_stay");
  });
  it("retains same-day reversal for an earlier scheduled departure", () => {
    expect(
      checkoutReversalWindow({
        ...stay,
        checkOutDate: "2026-11-30",
        departureDate: "2026-12-01",
      }),
    ).toBe("same_day");
  });
  it.each([null, "Invalid Date", "2026-11-29", "2026-12-02"])(
    "requires verified departure evidence inside the permitted period: %s",
    (departureDate) => {
      expect(checkoutReversalWindow({ ...stay, departureDate })).toBeNull();
    },
  );
  it("does not reopen a historical stay merely because the room is free", () => {
    expect(
      checkoutReversalWindow({
        ...stay,
        checkOutDate: "2026-11-30",
        departureDate: "2026-11-30",
      }),
    ).toBeNull();
  });
});
