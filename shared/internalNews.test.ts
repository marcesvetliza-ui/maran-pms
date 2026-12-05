import { describe, it, expect } from "vitest";
import {
  newsBucket,
  newsCreate,
  NEWS_DEFAULTS,
  NEWS,
  areaPermission,
} from "./internalNews";
describe("Novedades internas", () => {
  const base = {
    type: "notice" as const,
    startsOn: "2026-12-04",
    endsOn: "2026-12-04",
    isResolved: false,
    withdrawn: false,
  };
  it("aviso vence sin desaparecer del historial; tarea vencida conserva pendiente", () => {
    expect(newsBucket(base, "2026-12-04")).toBe("today");
    expect(newsBucket(base, "2026-12-05")).toBe("history");
    expect(newsBucket({ ...base, type: "task" }, "2026-12-05")).toBe(
      "previous",
    );
    expect(
      newsBucket({ ...base, type: "task", isResolved: true }, "2026-12-05"),
    ).toBe("history");
    expect(newsBucket({ ...base, withdrawn: true }, "2026-12-04")).toBe(
      "history",
    );
    expect(newsBucket(base, "2026-12-03")).toBe("upcoming");
    expect(
      newsBucket({ ...base, type: "board", endsOn: null }, "2027-01-04"),
    ).toBe("today");
  });
  it("rechaza fechas inexistentes, rangos invertidos y llegada sin reserva", () => {
    const x = {
      requestId: "7b4d3461-5d5c-47ad-b091-72800c2572d2",
      text: "Aviso",
      type: "notice",
      areas: ["reception"],
      startsOn: "2026-12-04",
      endsOn: "2026-12-04",
    };
    expect(newsCreate.safeParse({ ...x, startsOn: "2026-02-30" }).success).toBe(
      false,
    );
    expect(newsCreate.safeParse({ ...x, endsOn: "2026-12-03" }).success).toBe(
      false,
    );
    expect(newsCreate.safeParse({ ...x, dateMode: "arrival" }).success).toBe(
      false,
    );
    expect(
      newsCreate.parse({
        ...x,
        areas: ["restaurant", "reception", "restaurant"],
      }).areas,
    ).toEqual(["reception", "restaurant"]);
  });
  it("separa operar de ver áreas, sin entregar todas las áreas a recepción", () => {
    expect(NEWS_DEFAULTS[NEWS.operate]).toContain("reception");
    expect(NEWS_DEFAULTS[areaPermission("restaurant")]).not.toContain(
      "reception",
    );
    expect(NEWS_DEFAULTS[areaPermission("reception")]).toContain("reception");
    expect(NEWS_DEFAULTS[areaPermission("human_resources")]).toContain(
      "custom_rrhh",
    );
  });
});
