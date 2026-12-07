import { z } from "zod";
import { normalizePackageMoney } from "./packagePricing";

export const packageServiceLabels = {
  accommodation: "Alojamiento", breakfast: "Desayuno", dinner: "Cena",
  spa: "SPA", restaurant: "Restaurante", event: "Evento",
  transfer: "Traslado", other: "Otro",
} as const;

/** A service's type is already a description; additional wording is optional. */
export const packageServiceInput = z.object({
  id: z.string().min(1, "revisá el identificador del servicio").optional(),
  itemType: z.enum(["accommodation", "breakfast", "dinner", "spa", "restaurant", "event", "transfer", "other"], {
    errorMap: () => ({ message: "seleccioná un tipo de servicio válido" }),
  }),
  description: z.string({ invalid_type_error: "ingresá una descripción válida" }).optional().default(""),
  quantity: z.number({ invalid_type_error: "ingresá una cantidad entera mayor a cero" })
    .int("ingresá una cantidad entera mayor a cero").positive("ingresá una cantidad entera mayor a cero"),
  unitValue: z.union([z.string(), z.number(), z.null()]).optional().transform((v, ctx) => {
    if (v === undefined || v === null || v === "") return null;
    const value = normalizePackageMoney(v);
    if (value === null) {
      ctx.addIssue({ code: "custom", message: "revisá el valor del servicio" });
      return z.NEVER;
    }
    return value;
  }),
}).transform(row => ({ ...row, description: row.description.trim() || packageServiceLabels[row.itemType] }));

export function packageValidationMessage(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "Revisá los datos del paquete";
  const [section, index] = issue.path;
  const prefix = section === "items" && typeof index === "number" ? `Servicio incluido ${index + 1}: `
    : section === "roomPrices" && typeof index === "number" ? `Tarifa de habitación ${index + 1}: ` : "";
  // Zod's built-in messages must not leak an English technical error into the form.
  const message = /^(Expected |Invalid |String must |Number must |Required$)/.test(issue.message)
    ? "revisá el dato ingresado" : issue.message;
  return prefix + message;
}
