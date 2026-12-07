import { z } from "zod";

export type PackageOccupancyPrices = Record<string, string>;
export function normalizePackageMoney(
  value: unknown,
  signed = false,
): string | null {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    !["string", "number"].includes(typeof value)
  )
    return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const amount = Number(
    raw.includes(",") ? raw.replace(/\./g, "").replace(",", ".") : raw,
  );
  if (
    !Number.isFinite(amount) ||
    (!signed && amount < 0) ||
    Math.abs(amount) > 9999999999.99
  )
    return null;
  return amount.toFixed(2);
}
const amount = (signed = false) =>
  z.union([z.string(), z.number()]).transform((v, ctx) => {
    const result = normalizePackageMoney(v, signed);
    if (result === null) {
      ctx.addIssue({
        code: "custom",
        message: "Ingresá un importe válido, con hasta dos decimales",
      });
      return z.NEVER;
    }
    return result;
  });
export const packageOccupancyPricesInput = z
  .record(
    z
      .string()
      .regex(/^[1-9][0-9]?$/, "La ocupación debe ser de 1 a 99 personas"),
    z.union([z.string(), z.number(), z.null()]),
  )
  .nullable()
  .transform((values, ctx): PackageOccupancyPrices => {
    const result: PackageOccupancyPrices = {};
    for (const [pax, value] of Object.entries(values ?? {})) {
      if (value === null || (typeof value === "string" && !value.trim()))
        continue;
      const price = normalizePackageMoney(value);
      if (price === null)
        ctx.addIssue({
          code: "custom",
          path: [pax],
          message: "Ingresá un precio total válido para esa ocupación",
        });
      else result[pax] = price;
    }
    return result;
  });
export const packageRoomPriceInput = z.object({
  id: z.string().min(1, "revisá el identificador de la tarifa").optional(),
  roomTypeId: z.string().min(1, "seleccioná el tipo de habitación"),
  price: amount(),
  extraAmount: amount(true).optional(),
  occupancyPrices: packageOccupancyPricesInput.optional(),
});

type RoomPrice = {
  roomTypeId: string;
  price: string | number;
  occupancyPrices?: PackageOccupancyPrices | null;
};
type PricedPackage = { basePrice: string | number; roomPrices?: RoomPrice[] };
/** Total for the whole package and one room; never multiply by its occupants. */
export function resolvePackagePrice(
  pkg: PricedPackage,
  roomTypeId: string | null | undefined,
  guests: unknown,
) {
  const count = Number(guests);
  const occupancy =
    Number.isInteger(count) && count > 0 && count <= 99 ? count : null;
  const roomPrice = pkg.roomPrices?.find((p) => p.roomTypeId === roomTypeId);
  const override =
    occupancy === null
      ? undefined
      : roomPrice?.occupancyPrices?.[String(occupancy)];
  const normalized = normalizePackageMoney(override);
  if (normalized !== null)
    return {
      price: normalized,
      source: "occupancy" as const,
      occupancy,
      roomPrice,
    };
  return {
    price: String(roomPrice ? roomPrice.price : pkg.basePrice),
    source: roomPrice ? ("room" as const) : ("base" as const),
    occupancy,
    roomPrice,
  };
}
