import { it, expect } from "vitest";
import {
  boardCreate,
  boardEdit,
  boardBucket,
  emptyBoardForm,
} from "./boardItems";
const requestId = "11111111-1111-4111-8111-111111111111";
it("valida una indicación con fechas reales y una vigencia coherente", () => {
  const base = { ...emptyBoardForm(), text: "Sala de reuniones", requestId };
  expect(boardCreate.parse(base).text).toBe("Sala de reuniones");
  expect(
    boardCreate.safeParse({
      ...base,
      dateMode: "day",
      startsOn: "2026-02-30",
      endsOn: "2026-02-30",
    }).success,
  ).toBe(false);
  expect(
    boardCreate.safeParse({
      ...base,
      dateMode: "day",
      startsOn: "2026-12-10",
      endsOn: "2026-12-11",
    }).success,
  ).toBe(false);
  expect(
    boardCreate.safeParse({
      ...base,
      dateMode: "range",
      startsOn: "2026-12-11",
      endsOn: "2026-12-10",
    }).success,
  ).toBe(false);
  expect(boardEdit.safeParse({ ...base, expectedVersion: 0 }).success).toBe(
    false,
  );
  expect(
    boardCreate.safeParse({ ...base, unexpected: "other-board" }).success,
  ).toBe(false);
});
it("incluye ambos extremos del rango y separa próximas y anteriores", () => {
  const row = {
    isCompleted: false,
    startsOn: "2026-12-10",
    endsOn: "2026-12-12",
  };
  expect(boardBucket(row, "2026-12-09")).toBe("upcoming");
  expect(boardBucket(row, "2026-12-10")).toBe("active");
  expect(boardBucket(row, "2026-12-12")).toBe("active");
  expect(boardBucket(row, "2026-12-13")).toBe("history");
  expect(boardBucket({ ...row, isCompleted: true }, "2026-12-11")).toBe(
    "history",
  );
  expect(
    boardBucket(
      { isCompleted: false, startsOn: null, endsOn: null },
      "2027-01-01",
    ),
  ).toBe("active");
});
