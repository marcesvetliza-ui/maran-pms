import { z } from "zod";
import { supervisionInput } from "./xeniaSupervision";

export const operationSources = ["maran", "assistant"] as const;
export const operationSource = z.enum(operationSources);
const instant = z.string().datetime();
export const operationInput = z.object({
  centralRuntimeId: z.string().uuid(),
  observedAt: instant,
  health: z.object({ status: z.enum(["ready", "error", "unknown"]),
    revision: z.string().regex(/^[a-f0-9]{40}$/).nullable() }).strict(),
  backup: z.object({
    state: z.enum(["current", "running", "failed", "stale", "unknown"]),
    method: z.enum(["manifest_authenticated", "archive_readback_verified"]).nullable(),
    lastVerifiedAt: instant.nullable(),
  }).strict().refine(v => v.state !== "current" || !!(v.method && v.lastVerifiedAt)),
  usage: supervisionInput.shape.usage,
}).strict();
export type OperationSignal = z.infer<typeof operationInput>;
export type OperationSource = z.infer<typeof operationSource>;
