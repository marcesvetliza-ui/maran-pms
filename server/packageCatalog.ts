import { z } from "zod";
import { packageRoomPriceInput } from "@shared/packagePricing";
import { packageServiceInput } from "@shared/packageServices";
import { storage } from "./db-storage";

export const packagePartsInput = z
  .object({
    roomPrices: z.array(packageRoomPriceInput).optional(),
    items: z.array(packageServiceInput).optional(),
  })
  .superRefine((v, ctx) => {
    if (
      v.roomPrices &&
      new Set(v.roomPrices.map((r) => r.roomTypeId)).size !==
        v.roomPrices.length
    )
      ctx.addIssue({
        code: "custom",
        message: "Elegí una sola fila por tipo de habitación",
        path: ["roomPrices"],
      });
    for (const key of ["items", "roomPrices"] as const) {
      const ids = v[key]?.map((r) => r.id).filter(Boolean);
      if (ids && new Set(ids).size !== ids.length)
        ctx.addIssue({
          code: "custom",
          message: "Hay filas repetidas",
          path: [key],
        });
    }
  });
const invalid = () =>
  Object.assign(
    new Error(
      "Una fila cambió o no pertenece a este paquete. Volvé a abrirlo antes de guardar.",
    ),
    { statusCode: 409 },
  );
/** Caller owns the package lock and transaction. Preserve IDs used by hospitality. */
export async function savePackageParts(
  packageId: string,
  parts: z.output<typeof packagePartsInput>,
) {
  const current = await storage.getPackage(packageId);
  if (!current) throw invalid();
  if (parts.items) {
    const keep = new Set<string>();
    for (const row of parts.items) {
      const { id, ...data } = row;
      if (id) {
        if (!current.items.some((i) => i.id === id)) throw invalid();
        await storage.updatePackageItem(id, data);
        keep.add(id);
      } else
        keep.add((await storage.createPackageItem({ packageId, ...data })).id);
    }
    for (const old of current.items)
      if (!keep.has(old.id)) await storage.deletePackageItem(old.id);
  }
  if (parts.roomPrices) {
    const keep = new Set<string>();
    for (const row of parts.roomPrices) {
      const { id, ...data } = row;
      const existing = id
        ? current.roomPrices.find((r) => r.id === id)
        : current.roomPrices.find(
            (r) => r.roomTypeId === row.roomTypeId && !keep.has(r.id),
          );
      if (id && !existing) throw invalid();
      if (existing) {
        await storage.updatePackageRoomPrice(existing.id, data);
        keep.add(existing.id);
      } else
        keep.add(
          (await storage.createPackageRoomPrice({ packageId, ...data })).id,
        );
    }
    for (const old of current.roomPrices)
      if (!keep.has(old.id)) await storage.deletePackageRoomPrice(old.id);
  }
}
