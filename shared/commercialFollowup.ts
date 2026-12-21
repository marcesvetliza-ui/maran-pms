import { z } from "zod";
export const COMMERCIAL = {
  view: "sidebar:/presupuestos/seguimiento",
  create: "sidebar:/presupuestos/seguimiento/nuevo",
  manage: "api:commercial:followup:manage",
} as const;
export const COMMERCIAL_ROOT = "/api/commercial-followup";
/** Independent opt-in permissions: historical grants never reactivate Maran. */
export const XENIA_FOLLOWUP = {
  view: "sidebar:/xenia/commercial-followup",
  create: "sidebar:/xenia/commercial-followup/new",
  manage: "api:xenia:commercial-followup:manage",
} as const;
export const XENIA_FOLLOWUP_ROOT = "/api/xenia/commercial-followup";
export function xeniaFollowupRequest(method: string, path: string): boolean {
  const root = XENIA_FOLLOWUP_ROOT;
  if (method === "GET") return path === root || path === root + "/" ||
    ["/source", "/owners", "/lookup"].some(p => path === root + p) ||
    new RegExp("^" + root + "/(?:operations/)?[0-9a-f-]{36}$", "i").test(path);
  return method === "POST" && (path === root || path === root + "/" || path === root + "/preview" ||
    new RegExp("^" + root + "/[0-9a-f-]{36}/(?:edit|actions)$", "i").test(path));
}
export const COMMERCIAL_OUTCOMES = {
  open: "Abierto",
  won: "Concretado",
  lost: "No concretado",
  cancelled: "Cancelado",
} as const;
export const COMMERCIAL_VIEWS = {
  overdue: "Vencidos",
  today: "Para hoy",
  upcoming: "Próximos",
  unscheduled: "Sin próxima acción",
  closed: "Cerrados",
} as const;
const id = z.string().trim().min(1).max(100);
export const commercialDay = z
  .string()
  .regex(/^20\d{2}-\d{2}-\d{2}$/)
  .refine((v) => {
    const n = Date.parse(v + "T12:00:00Z");
    return Number.isFinite(n) && new Date(n).toISOString().slice(0, 10) === v;
  }, "Indicá una fecha válida");
export const commercialLink = z
  .object({ type: z.enum(["guest", "reservation", "quote"]), id })
  .strict();
const fields = {
  name: z.string().trim().min(1, "Indicá el nombre").max(180),
  email: z
    .union([
      z.literal(""),
      z.string().trim().email("Revisá el correo").max(180),
    ])
    .default(""),
  phone: z.string().trim().max(80).default(""),
  interest: z
    .string()
    .trim()
    .min(1, "Indicá qué le interesa o qué ofrecer")
    .max(240),
  nextAction: z.string().trim().max(300).default(""),
  nextOn: commercialDay.nullable().default(null),
  ownerId: id.nullable().default(null),
  notes: z.string().trim().max(4000).default(""),
  source: commercialLink.nullable().default(null),
};
export const commercialCreate = z
  .object({ requestId: z.string().uuid(), ...fields })
  .strict()
  .refine(
    (v) => v.source || v.email || v.phone.replace(/\D/g, "").length >= 6,
    {
      message: "Indicá un correo o teléfono para poder retomar la consulta",
      path: ["phone"],
    },
  );
export const commercialEdit = z
  .object({
    requestId: z.string().uuid(),
    expectedVersion: z.number().int().positive(),
    ...fields,
  })
  .strict()
  .refine(
    (v) => v.source || v.email || v.phone.replace(/\D/g, "").length >= 6,
    {
      message: "Indicá un correo o teléfono para poder retomar la consulta",
      path: ["phone"],
    },
  );
export const commercialAction = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("contact"),
      requestId: z.string().uuid(),
      expectedVersion: z.number().int().positive(),
      channel: z.enum(["phone", "email", "whatsapp", "in_person", "other"]),
      notes: z.string().trim().min(1, "Contá brevemente qué pasó").max(4000),
      nextAction: z.string().trim().max(300).default(""),
      nextOn: commercialDay.nullable().default(null),
    })
    .strict(),
  z
    .object({
      kind: z.literal("close"),
      requestId: z.string().uuid(),
      expectedVersion: z.number().int().positive(),
      outcome: z.enum(["won", "lost", "cancelled"]),
      notes: z.string().trim().max(4000).default(""),
      resultLink: commercialLink.nullable().default(null),
    })
    .strict(),
  z
    .object({
      kind: z.literal("reopen"),
      requestId: z.string().uuid(),
      expectedVersion: z.number().int().positive(),
      notes: z.string().trim().min(1, "Indicá un motivo").max(4000),
    })
    .strict(),
  z
    .object({
      kind: z.literal("preference"),
      requestId: z.string().uuid(),
      expectedVersion: z.number().int().positive(),
      blocked: z.boolean(),
      notes: z.string().trim().min(1, "Indicá el pedido o motivo").max(4000),
    })
    .strict(),
]);
export function commercialContactKeys(v: {
  guestId?: string | null;
  email?: string | null;
  phone?: string | null;
}): string[] {
  const email = (v.email || "").trim().toLowerCase(),
    phone = (v.phone || "").replace(/\D/g, "");
  return [
    ...new Set(
      [
        v.guestId ? "guest:" + v.guestId : "",
        email ? "email:" + email : "",
        phone.length >= 6 ? "phone:" + phone : "",
      ].filter(Boolean),
    ),
  ].sort();
}
export type CommercialLink = z.infer<typeof commercialLink>;
export type CommercialOpportunity = {
  id: string;
  name: string;
  email: string;
  phone: string;
  interest: string;
  notes: string;
  nextAction: string;
  nextOn: string | null;
  ownerId: string | null;
  ownerName: string | null;
  source: CommercialLink | null;
  sourceLabel: string;
  guestId: string | null;
  outcome: keyof typeof COMMERCIAL_OUTCOMES;
  version: number;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  lastContactAt: string | null;
  noContact: boolean;
  resultLink: CommercialLink | null;
  resultLabel: string;
};
export type CommercialActivity = {
  id: string;
  kind: string;
  notes: string;
  actorName: string;
  createdAt: string;
  detail: Record<string, unknown>;
};
export type CommercialLookup = {
  id: string;
  label: string;
  name?: string;
  email?: string;
  phone?: string;
  contact?: string;
  guestId?: string | null;
};
export type CommercialDraft = z.input<typeof commercialCreate>;
