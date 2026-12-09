import { z } from "zod";
export const groupRestoreChoiceSchema = z
  .object({
    reservationIds: z.array(z.string().min(1).max(100)).min(1).max(100),
    roomReassignments: z.record(z.string().min(1).max(100)).optional(),
  })
  .strict();
export const groupRestoreConfirmSchema = groupRestoreChoiceSchema.extend({
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  reason: z.string().trim().min(5).max(1000),
  confirmed: z.literal(true),
});
export const groupBlockDeleteSchema = z
  .object({
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    reason: z.string().trim().min(5).max(1000),
    confirmed: z.literal(true),
  })
  .strict();
export type GroupRestoreChoice = z.infer<typeof groupRestoreChoiceSchema>;
export type GroupRestorePreview = {
  fingerprint: string;
  canRestore: boolean;
  blockers: string[];
  rows: Array<{
    id: string;
    code: string;
    category: string;
    checkIn: string;
    checkOut: string;
    total: string;
    roomId: string | null;
    originalRoomNumber: string;
    rooms: Array<{ id: string; number: string }>;
  }>;
  blocks: Array<{
    id: string | null;
    category: string;
    beforeQuantity: number;
    quantity: number;
    checkIn: string;
    checkOut: string;
  }>;
  recoveredActiveSlots: number;
};
export type GroupBlockDeletePreview = {
  fingerprint: string;
  canDelete: boolean;
  blockers: string[];
  category: string;
  quantity: number;
  reservations: Array<{
    id: string;
    code: string;
    roomNumber: string;
    checkIn: string;
    checkOut: string;
  }>;
};

export const groupSlotReleaseSchema = groupBlockDeleteSchema;
export type GroupSlotReleasePreview = {
  fingerprint: string;
  canRelease: boolean;
  blockers: string[];
  groupName: string;
  category: string;
  beforeQuantity: number;
  afterQuantity: number;
  linkedReservations: number;
  checkIn: string;
  checkOut: string;
};
