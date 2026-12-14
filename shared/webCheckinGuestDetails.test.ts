import { afterEach, expect, it, vi } from "vitest";
import { emptyStayProfile } from "./guestStayProfile";
import { webCheckinGuestDetailsSchema as schema, webCheckinGuestPatch, webCheckinToday } from "./webCheckinGuestDetails";

afterEach(() => vi.useRealTimers());

it("keeps birthdays optional and validates calendar dates in Argentine time", () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-15T01:00:00Z"));
  expect(webCheckinToday()).toBe("2026-12-14");
  expect(schema.parse({})).toEqual({ dateOfBirth: null, vehicle: null });
  expect(schema.parse({ dateOfBirth: "2000-02-29" }).dateOfBirth).toBe("2000-02-29");
  for (const value of ["2026-12-15", "2001-02-29", "2020-02-31", "14/12/2000", "unknown"]) expect(schema.safeParse({ dateOfBirth: value }).success).toBe(false);
});

it("accepts an omitted vehicle but requires a plate for any vehicle details", () => {
  expect(schema.parse({ vehicle: { plate: "", brand: "", color: "" } }).vehicle).toBeNull();
  expect(schema.safeParse({ vehicle: { plate: "", brand: "Toyota" } }).success).toBe(false);
  expect(schema.parse({ vehicle: { plate: " aa123bb ", brand: " Toyota " } }).vehicle).toEqual({ plate: "AA123BB", brand: "Toyota", model: "", color: "" });
  expect(schema.safeParse({ vehicle: { plate: "x".repeat(51) } }).success).toBe(false);
});

it("never erases remembered guest data when optional fields are left blank", () => {
  expect(webCheckinGuestPatch({ fechaNacimiento: "1990-01-03", vehiculoPatente: "OLD123" }, schema.parse({}), "unused")).toEqual({});
});

it("updates the matching vehicle while preserving other cars, family and pets", () => {
  const profile = { ...emptyStayProfile(),
    vehicles: [{ id: "saved", plate: "AA 123 BB", brand: "Toyota", model: "Yaris", color: "Azul" }, { id: "other", plate: "OLD123", brand: "", model: "", color: "" }],
    pets: [{ id: "pet", name: "Lola", species: "Perro", notes: "" }],
  };
  const patch = webCheckinGuestPatch({ stayProfile: profile }, schema.parse({ dateOfBirth: "1995-03-02", vehicle: { plate: "aa123bb", color: "Rojo" } }), "new");
  expect(patch.fechaNacimiento).toBe("1995-03-02");
  expect(patch.stayProfile?.vehicles).toEqual([{ ...profile.vehicles[0], plate: "AA123BB", color: "Rojo" }, profile.vehicles[1]]);
  expect(patch.stayProfile?.pets).toEqual(profile.pets);
  expect(patch.vehiculoMarca).toBe("Toyota");
});

it("keeps old vehicles when remembering a different arrival vehicle", () => {
  const patch = webCheckinGuestPatch({ vehiculoPatente: "OLD123", vehiculoMarca: "Ford" }, schema.parse({ vehicle: { plate: "NEW123" } }), "new");
  expect(patch.stayProfile?.vehicles.map(row => row.plate)).toEqual(["NEW123", "OLD123"]);
});
