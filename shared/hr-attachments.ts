import { z } from "zod";

export const HR_ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;
export const hrAttachmentInput = z
  .object({
    requestId: z.string().uuid(),
    name: z
      .string()
      .trim()
      .min(1)
      .max(180)
      .regex(
        /^[^\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+$/,
        "Revisá el nombre del archivo",
      ),
    confidential: z.boolean().default(true),
    submissionId: z.string().uuid().nullable().default(null),
    noteId: z.string().uuid().nullable().default(null),
  })
  .strict()
  .refine((v) => !(v.submissionId && v.noteId), "Elegí una sola vinculación");

export type HrAttachment = {
  id: string;
  name: string;
  contentType: string;
  byteSize: number;
  sha256: string;
  confidential: boolean;
  submissionId: string | null;
  noteId: string | null;
  createdAt: string;
  createdBy: string;
  retiredAt: string | null;
  retireReason: string | null;
};
