import { z } from "zod";

// One assignable permission protects the page, lookups, history and every write.
// A sidebar resource also gives a gift-only custom role a valid landing page.
export const HOSPITALITY_GIFTS_PERMISSION = "sidebar:/hospitality/presents";
export const HOSPITALITY_GIFTS_ROOT = "/api/hospitality/presents";
export const GIFT_OCCASIONS = {
  hospitality: "Atención de hospitalidad",
  birthday: "Cumpleaños",
  anniversary: "Aniversario",
  commercial: "Atención comercial",
  compensation: "Compensación",
  other: "Otro motivo",
} as const;
const id = z.string().trim().min(1).max(100);
export const giftDay = z
  .string()
  .regex(/^20\d{2}-\d{2}-\d{2}$/)
  .refine((v) => {
    const n = Date.parse(v + "T12:00:00Z");
    return Number.isFinite(n) && new Date(n).toISOString().slice(0, 10) === v;
  }, "Elegí una fecha válida");
const quantity = z
  .number()
  .finite()
  .positive()
  .max(9999999)
  .refine(
    (n) => Math.abs(n * 1000 - Math.round(n * 1000)) < 0.00001,
    "Usá hasta tres decimales",
  );
const present = z.union([
  z.object({ id }).strict(),
  z
    .object({
      name: z.string().trim().min(1, "Indicá el presente").max(180),
      location: z.string().trim().max(180).default(""),
      inventoryItemId: id.nullable().default(null),
      warehouseId: id.nullable().default(null),
    })
    .strict(),
]);
const link = z
  .object({
    type: z.enum(["reservation", "room", "company", "group"]),
    id,
  })
  .strict()
  .nullable()
  .default(null);
const recipient = {
  recipient: z.string().trim().min(1, "Indicá a quién se entrega").max(200),
  guestId: id.nullable().default(null),
  occasion: z
    .enum([
      "hospitality",
      "birthday",
      "anniversary",
      "commercial",
      "compensation",
      "other",
    ])
    .default("hospitality"),
  link,
  notes: z.string().trim().max(2000).default(""),
};
export const giftAcquisitionInput = z
  .object({
    requestId: z.string().uuid(),
    present,
    quantity,
    unit: z.string().trim().min(1).max(40).optional(),
    date: giftDay,
    mode: z.enum(["receipt", "existing"]).default("receipt"),
    provenance: z.string().trim().max(200).default(""),
    totalCost: z
      .number()
      .finite()
      .nonnegative()
      .max(999999999)
      .nullable()
      .default(null),
    reference: z.string().trim().max(200).default(""),
    notes: z.string().trim().max(2000).default(""),
  })
  .strict();
export const giftPlanInput = z
  .object({
    requestId: z.string().uuid(),
    present,
    quantity,
    unit: z.string().trim().min(1).max(40).optional(),
    date: giftDay,
    ...recipient,
  })
  .strict();
export const giftDeliveryInput = z
  .object({
    requestId: z.string().uuid(),
    present,
    quantity,
    unit: z.string().trim().min(1).max(40).optional(),
    date: giftDay,
    ...recipient,
    deliveredBy: z.string().trim().max(180).default(""),
  })
  .strict();
export const giftConfirmInput = z
  .object({
    requestId: z.string().uuid(),
    expectedVersion: z.number().int().positive(),
    quantity,
    date: giftDay,
    deliveredBy: z.string().trim().max(180).default(""),
  })
  .strict();
export const giftCancelInput = z
  .object({
    requestId: z.string().uuid(),
    expectedVersion: z.number().int().positive(),
    reason: z.string().trim().min(3, "Indicá un motivo breve").max(1000),
  })
  .strict();
export const giftRetryInput = z
  .object({ requestId: z.string().uuid() })
  .strict();
export const giftCatalogEditInput = z
  .object({
    requestId: z.string().uuid(),
    expectedVersion: z.number().int().positive(),
    name: z.string().trim().min(1).max(180),
    location: z.string().trim().max(180),
    reason: z.string().trim().min(3, "Indicá un motivo breve").max(1000),
  })
  .strict();
export const giftEditPlanInput = giftPlanInput
  .extend({
    expectedVersion: z.number().int().positive(),
    reason: z.string().trim().min(3, "Indicá un motivo breve").max(1000),
  })
  .strict();
export type GiftSelection = z.infer<typeof present>;
export type GiftLink = z.infer<typeof link>;
export type HospitalityGift = {
  id: string;
  name: string;
  location: string;
  inventoryItemId: string;
  warehouseId: string;
  warehouseName: string;
  unit: string;
  stock: string;
  pendingStock: string;
  active: boolean;
  version: number;
};
export type HospitalityGiftPlan = {
  id: string;
  giftId: string;
  giftName: string;
  quantity: string;
  deliveredQuantity: string;
  unit: string;
  date: string;
  recipient: string;
  guestId: string | null;
  occasion: keyof typeof GIFT_OCCASIONS;
  link: GiftLink;
  linkLabel: string;
  notes: string;
  createdByName: string;
  createdAt: string;
  version: number;
  cancelledAt: string | null;
  cancelledByName: string | null;
  cancelReason: string;
};
export type HospitalityGiftRecord = {
  id: string;
  kind: "acquisition" | "delivery";
  giftId: string;
  giftName: string;
  quantity: string;
  unit: string;
  date: string;
  recipient: string;
  guestId: string | null;
  occasion: keyof typeof GIFT_OCCASIONS;
  link: GiftLink;
  linkLabel: string;
  notes: string;
  provenance: string;
  totalCost: string | null;
  reference: string;
  existingStock: boolean;
  planId: string | null;
  deliveredBy: string;
  createdByName: string;
  createdAt: string;
  version: number;
  voidedAt: string | null;
  voidedByName: string | null;
  voidReason: string;
  stockStatus: "none" | "pending" | "completed" | "cancelled";
  stockMessage: string | null;
};
