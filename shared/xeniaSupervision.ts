import { z } from "zod";

export const SIGNAL_MAX_AGE_MS = 15 * 60_000;
const uuid = z.string().uuid();
const revision = z.string().regex(/^[a-f0-9]{40}$/);
const instant = z.string().datetime();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(value + "T12:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});
const dollars = z.number().finite().min(0).max(1_000_000);
const backup = z.object({
  state: z.enum(["unverified", "running", "failed", "verified"]),
  lastAttemptAt: instant.nullable(),
  lastVerifiedAt: instant.nullable(),
  verificationId: uuid.nullable(),
  archiveDigest: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  archiveBytes: z.number().int().positive().max(1024 ** 3).nullable(),
}).strict().superRefine((value, context) => {
  const evidence = [value.lastVerifiedAt, value.verificationId, value.archiveDigest, value.archiveBytes];
  if (evidence.some(v => v !== null) && !evidence.every(v => v !== null) ||
      value.state === "verified" && !evidence.every(v => v !== null) ||
      value.state === "unverified" && evidence.some(v => v !== null) ||
      value.state !== "unverified" && value.lastAttemptAt === null)
    context.addIssue({ code: "custom", message: "La evidencia del respaldo está incompleta." });
});
export const supervisionInput = z.object({
  databaseId: uuid,
  runtimeId: uuid,
  revision,
  observedAt: instant,
  assistant: z.object({
    state: z.enum(["ready", "disabled", "error", "unknown"]),
    revision: revision.nullable(),
  }).strict().refine(value => value.state !== "ready" || value.revision !== null).nullable(),
  backups: z.object({ pms: backup.nullable(), assistant: backup.nullable() }).strict(),
  usage: z.object({
    day,
    spentUSD: dollars,
    reservedUSD: dollars,
    limitUSD: dollars.refine(value => value > 0),
    uncertain: z.boolean(),
  }).strict().nullable(),
}).strict();
export type SupervisionSignal = z.infer<typeof supervisionInput>;
export const supervisionQuery = z.object({
  after: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
}).strict();

export function supervisionDay(date: Date) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const part = (kind: string) => parts.find(value => value.type === kind)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}
