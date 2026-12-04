import { z } from "zod";
export const HANDOVER_PERMISSION = "api:hospitality:handover";
export const handoverKind = z.enum(["alert", "stay_note", "general"]);
export type HandoverKind = z.infer<typeof handoverKind>;
export const sourceId = z.string().trim().min(1).max(180);
const optionalId = sourceId.nullable().default(null);
const short = z.string().trim().max(2000).default("");
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const d = new Date(s + "T12:00:00Z");
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "Fecha inválida");
export const generalFields = z
  .object({
    title: z.string().trim().min(1, "Ingresá un título").max(180),
    description: short,
    priority: z.enum(["low", "normal", "high", "critical"]).default("normal"),
  })
  .strict();
export const generalCreate = generalFields
  .extend({
    requestId: z.string().uuid(),
    ownerId: optionalId,
    dueOn: day.nullable().default(null),
  })
  .strict();
export const followupInput = z
  .object({
    ownerId: optionalId,
    dueOn: day.nullable().default(null),
    expectedVersion: z.number().int().nonnegative(),
  })
  .strict();
export const sourceAction = z
  .object({
    action: z.enum(["resolve", "reopen"]),
    expectedFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    note: z.string().trim().max(1000).default(""),
  })
  .strict();
export const passInput = z
  .object({
    requestId: z.string().uuid(),
    title: z.string().trim().min(1).max(180),
    message: short,
    recipientId: optionalId,
    items: z
      .array(z.object({ kind: handoverKind, id: sourceId }).strict())
      .max(200),
  })
  .strict()
  .refine(
    (x) => new Set(x.items.map(itemKey)).size === x.items.length,
    "Hay pendientes repetidos",
  );
export const receiptInput = z
  .object({ message: z.string().trim().max(1000).default("") })
  .strict();
export function itemKey(i: { kind: string; id: string }) {
  return i.kind + ":" + i.id;
}
export type HandoverItem = {
  kind: HandoverKind;
  id: string;
  title: string;
  description: string;
  priority: string;
  areas: string[];
  reservationId: string | null;
  reservationCode: string | null;
  guestName: string | null;
  roomNumber: string | null;
  stayStatus: string | null;
  arrival: string | null;
  isResolved: boolean;
  sourceStatus: string;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
  relevant: boolean;
  sourceFingerprint: string;
  followup: {
    version: number;
    ownerId: string | null;
    ownerName: string | null;
    dueOn: string | null;
  };
};
export type HandoverUser = { id: string; name: string };
export type HandoverReceipt = {
  id: string;
  name: string;
  at: string;
  message: string;
};
export type ReceptionPass = {
  id: string;
  requestId: string;
  title: string;
  message: string;
  recipientId: string | null;
  recipientName: string | null;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  itemCount: number;
  receipts: HandoverReceipt[];
};
export type ReceptionPassDetail = ReceptionPass & {
  items: HandoverItem[];
  current: Array<HandoverItem | null>;
};
export function handoverItemLink(item: { kind: HandoverKind; id: string }) {
  return item.kind === "alert"
    ? `/hospitality?tab=dashboard&alertId=${encodeURIComponent(item.id)}`
    : item.kind === "stay_note"
      ? `/hospitality?tab=stay-notes&noteId=${encodeURIComponent(item.id)}`
      : null;
}
export function handoverItemProgress(
  saved: HandoverItem,
  current: HandoverItem | null,
) {
  if (!current) return "Origen no disponible";
  if (current.isResolved) return "Resuelto";
  if (
    current.sourceFingerprint !== saved.sourceFingerprint ||
    (["version", "ownerId", "ownerName", "dueOn"] as const).some(
      (k) => current.followup[k] !== saved.followup[k],
    )
  )
    return "Pendiente con cambios";
  return "Pendiente";
}
export const handoverOverdue = (item: HandoverItem, today: string) =>
  !item.isResolved && !!item.followup.dueOn && item.followup.dueOn < today;
