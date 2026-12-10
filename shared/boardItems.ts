import { z } from "zod";
import { newsArea, newsDay, type NewsArea } from "./internalNews";
export const BOARD_ROOT = "/api/internal-news/board-items";
const fields = z.object({
  text: z.string().trim().min(1, "Escribí la indicación").max(2000),
  note: z.string().max(2000).default(""),
  dateMode: z.enum(["none", "day", "range"]),
  startsOn: newsDay.nullable(),
  endsOn: newsDay.nullable(),
});
const valid = (v: z.infer<typeof fields>) =>
  v.dateMode === "none"
    ? v.startsOn === null && v.endsOn === null
    : !!v.startsOn &&
      !!v.endsOn &&
      v.endsOn >= v.startsOn &&
      (v.dateMode !== "day" || v.startsOn === v.endsOn);
export const boardCreate = fields
  .extend({ requestId: z.string().uuid() })
  .strict()
  .refine(valid, "Revisá la fecha o el rango de la indicación");
export const boardEdit = fields
  .extend({
    requestId: z.string().uuid(),
    expectedVersion: z.number().int().positive(),
  })
  .strict()
  .refine(valid, "Revisá la fecha o el rango de la indicación");
export const boardAction = z
  .object({
    requestId: z.string().uuid(),
    expectedVersion: z.number().int().positive(),
    action: z.enum(["complete", "reopen"]),
  })
  .strict();
export type BoardForm = z.infer<typeof fields>;
export type BoardItem = BoardForm & {
  id: string;
  area: NewsArea;
  version: number;
  isCompleted: boolean;
  completedBy: string | null;
  completedAt: string | null;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedByName: string;
  updatedAt: string;
  legacySourceId: string | null;
  canEdit: boolean;
  canComplete: boolean;
};
export type BoardHistory = {
  items: BoardItem[];
  total: number;
  page: number;
  maxPages: number;
};
export function boardBucket(
  i: Pick<BoardItem, "isCompleted" | "startsOn" | "endsOn">,
  today: string,
) {
  if (i.isCompleted || (i.endsOn && i.endsOn < today)) return "history";
  if (i.startsOn && i.startsOn > today) return "upcoming";
  return "active";
}
export const emptyBoardForm = (): BoardForm => ({
  text: "",
  note: "",
  dateMode: "none",
  startsOn: null,
  endsOn: null,
});
export { newsArea as boardArea };
