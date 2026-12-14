import { z } from "zod";
import { getGuestStayProfile, guestStayProfileSchema } from "./guestStayProfile";
import type { GuestStayProfile } from "./guestStayProfile";

export function webCheckinToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());
}

const optionalDate = z.string().trim().refine(value => {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value && value <= webCheckinToday();
}, "Ingresá una fecha de nacimiento válida, que no sea futura.");

export const webCheckinGuestDetailsSchema = z.object({
  dateOfBirth: optionalDate.nullish().transform(value => value || null),
  vehicle: z.object({
    plate: z.string().trim().max(50),
    brand: z.string().trim().max(150).default(""),
    model: z.string().trim().max(150).default(""),
    color: z.string().trim().max(150).default(""),
  }).strict().nullish(),
}).strict().superRefine(({ vehicle }, context) => {
  if (vehicle && !vehicle.plate && [vehicle.brand, vehicle.model, vehicle.color].some(Boolean)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["vehicle", "plate"], message: "Completá la patente del vehículo o dejá todos sus datos vacíos." });
  }
}).transform(({ dateOfBirth, vehicle }) => ({
  dateOfBirth,
  vehicle: vehicle?.plate ? { ...vehicle, plate: vehicle.plate.toUpperCase() } : null,
}));

export type WebCheckinGuestDetails = z.infer<typeof webCheckinGuestDetailsSchema>;

type SavedGuest = Parameters<typeof getGuestStayProfile>[0] & { fechaNacimiento?: string | null };

// Blank optional declarations do not erase remembered guest data.
export function webCheckinGuestPatch(guest: SavedGuest | null | undefined, details: WebCheckinGuestDetails, newVehicleId: string) {
  const result: { fechaNacimiento?: string; stayProfile?: GuestStayProfile; vehiculoPatente?: string; vehiculoMarca?: string; vehiculoModelo?: string; vehiculoColor?: string } = {};
  if (details.dateOfBirth) result.fechaNacimiento = details.dateOfBirth;
  if (details.vehicle) {
    const profile = getGuestStayProfile(guest);
    const key = (plate: string) => plate.replace(/[\s-]/g, "").toUpperCase();
    const previous = profile.vehicles.find(vehicle => key(vehicle.plate) === key(details.vehicle!.plate));
    const vehicle = {
      id: previous?.id ?? newVehicleId, plate: details.vehicle.plate,
      brand: details.vehicle.brand || previous?.brand || "",
      model: details.vehicle.model || previous?.model || "",
      color: details.vehicle.color || previous?.color || "",
    };
    result.stayProfile = guestStayProfileSchema.parse({ ...profile, vehicles: [vehicle, ...profile.vehicles.filter(row => row.id !== previous?.id)] });
    Object.assign(result, { vehiculoPatente: vehicle.plate, vehiculoMarca: vehicle.brand, vehiculoModelo: vehicle.model, vehiculoColor: vehicle.color });
  }
  return result;
}
