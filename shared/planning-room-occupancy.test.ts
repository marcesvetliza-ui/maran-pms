import { describe, expect, it } from "vitest";
import { planningAssignmentOn, blocksPlanningMove } from "./planning-room-occupancy";

const stay = {
  roomId: "r206", roomTypeId: "suite", status: "checked_out",
  checkInDate: "2026-11-26", checkOutDate: "2026-12-01",
  checkedOutAt: new Date("2026-11-30T13:00:00Z"),
};
describe("Planning after a physical departure", () => {
  it("preserves previous nights and frees the departure date and contracted nights still unused", () => {
    expect(planningAssignmentOn(stay, "2026-11-29", "2026-11-30")?.roomId).toBe("r206");
    expect(planningAssignmentOn(stay, "2026-11-30", "2026-11-30")).toBeUndefined();
    expect(stay.checkOutDate).toBe("2026-12-01");
  });
  it("uses Argentina's date even near UTC midnight and for a legacy UTC timestamp", () => {
    for (const checkedOutAt of [new Date("2026-11-30T01:00:00Z"), "2026-11-30 01:00:00"]) {
      expect(planningAssignmentOn({ ...stay, checkedOutAt }, "2026-11-28", "2026-11-30")).toBeDefined();
      expect(planningAssignmentOn({ ...stay, checkedOutAt }, "2026-11-29", "2026-11-30")).toBeUndefined();
    }
  });
  it("legacy departures release current/future dates without inventing a historical departure date", () => {
    for (const checkedOutAt of [null, "invalid"]) {
      expect(planningAssignmentOn({ ...stay, checkedOutAt }, "2026-11-29", "2026-11-30")).toBeDefined();
      expect(planningAssignmentOn({ ...stay, checkedOutAt }, "2026-11-30", "2026-11-30")).toBeUndefined();
    }
  });
  it("keeps real reservations and completed room moves blocking their own intervals", () => {
    const active = { ...stay, status: "checked_in", roomId: "r504", roomHistory: [{ roomId: "r206", roomTypeId: "suite", from: "2026-11-26", to: "2026-11-28" }] };
    expect(planningAssignmentOn(active, "2026-11-27", "2026-11-30")?.roomId).toBe("r206");
    expect(planningAssignmentOn(active, "2026-11-30", "2026-11-30")?.roomId).toBe("r504");
    expect(blocksPlanningMove("checked_in")).toBe(true);
    expect(blocksPlanningMove("confirmed")).toBe(true);
    expect(blocksPlanningMove(undefined)).toBe(true);
    expect(blocksPlanningMove("checked_out")).toBe(false);
  });
});
