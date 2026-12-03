import { assignmentOn, type AssignedStay } from "./roomAssignments";

type PlanningStay = AssignedStay & {
  status: string;
  checkedOutAt?: Date | string | null;
};
const departureDayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Argentina/Buenos_Aires",
  year: "numeric", month: "2-digit", day: "2-digit",
});

/** A closed account can retain contracted nights without reserving the room. */
export function planningAssignmentOn(stay: PlanningStay, date: string, today: string) {
  const assignment = assignmentOn(stay, date);
  if (!assignment) return undefined;
  if (stay.status === "checked_out") {
    let departureDay = today;
    if (stay.checkedOutAt) {
      // Database timestamps follow UTC, including legacy strings without an offset.
      let value = stay.checkedOutAt;
      if (typeof value === "string" && !/(Z|[+-]\d{2}:?\d{2})$/i.test(value)) {
        value = value.replace(" ", "T") + "Z";
      }
      const instant = value instanceof Date ? value : new Date(value);
      if (Number.isFinite(instant.getTime())) {
        departureDay = departureDayFormatter.format(instant);
      }
    }
    // Legacy departures without a timestamp release today/future; keep their past history.
    if (date >= departureDay) return undefined;
  }
  return assignment;
}

/** Historical cells from an older API response must never block a new assignment. */
export function blocksPlanningMove(status: string | undefined) {
  return !["checked_out", "cancelled", "no_show"].includes(status || "");
}
