import { sql } from "drizzle-orm";
import { db } from "../db";

type CatalogRow = {
  descripcion?: unknown;
  catalogItem?: { source?: unknown; id?: unknown };
  conceptoLibre?: unknown;
  spaTreatmentId?: unknown;
  giftBeneficiaryName?: unknown;
  giftExpiresAt?: unknown;
};

/** Admite conceptos manuales explícitos y verifica los vínculos del catálogo. */
export async function verifySaleCatalog(items: unknown): Promise<string | null> {
  if (!Array.isArray(items) || items.length === 0) return "Agregá al menos un concepto del catálogo o un concepto libre";

  for (const [index, raw] of items.entries()) {
    const item = raw as CatalogRow | null;
    if (item?.conceptoLibre === true) {
      if (typeof item.descripcion !== "string" || !item.descripcion.trim()) return `El concepto libre ${index + 1} requiere una descripción`;
      if (item.catalogItem != null || item.spaTreatmentId != null || item.giftBeneficiaryName != null || item.giftExpiresAt != null) {
        return `El concepto libre ${index + 1} no puede tener vínculos de catálogo o de SPA`;
      }
      continue;
    }
    const source = item?.catalogItem?.source;
    const id = item?.catalogItem?.id;
    if (typeof id !== "string" || !id.trim()) return `El concepto ${index + 1} debe elegirse del catálogo`;

    let name: string | undefined;
    if (source === "accommodation" && id === "alojamiento") {
      name = "Alojamiento en Hotel Maran";
    } else if (source === "charge_type") {
      const result = await db.execute(sql`SELECT description FROM charge_types WHERE id = ${id} AND active = true LIMIT 1`);
      name = (result.rows[0] as { description?: string } | undefined)?.description;
    } else if (source === "restaurant") {
      const result = await db.execute(sql`SELECT name FROM menu_items WHERE id = ${id} AND is_available IS DISTINCT FROM 'false' AND is_active IS DISTINCT FROM 'false' LIMIT 1`);
      name = (result.rows[0] as { name?: string } | undefined)?.name;
    } else if (source === "spa") {
      const result = await db.execute(sql`SELECT name FROM spa_treatments WHERE id = ${id} AND is_active IS DISTINCT FROM 'false' LIMIT 1`);
      name = (result.rows[0] as { name?: string } | undefined)?.name;
    }
    if (!name) return `El concepto ${index + 1} ya no está disponible en el catálogo`;
    if (item?.descripcion !== name) return `El concepto ${index + 1} no coincide con el catálogo; volvé a seleccionarlo`;
    if (source === "spa" ? item.spaTreatmentId !== id : !!item?.spaTreatmentId) {
      return `El concepto ${index + 1} no coincide con el tratamiento seleccionado`;
    }
  }
  return null;
}
