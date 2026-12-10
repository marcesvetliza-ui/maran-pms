import { z } from "zod";
import type { SystemUserRole } from "./schema";
export const NEWS = {
  view: "sidebar:/hospitality/internal-news",
  operate: "api:internal-news:operate",
  edit: "api:internal-news:edit",
} as const;
export const NEWS_AREAS = {
  reception: "Recepción",
  housekeeping: "Housekeeping",
  restaurant: "Restaurant",
  spa: "SPA",
  maintenance: "Mantenimiento",
  events: "Eventos",
  commercial: "Comercial",
  administration: "Administración",
  human_resources: "Recursos Humanos",
  warehouse: "Depósito",
  security: "Seguridad",
} as const;
export type NewsArea = keyof typeof NEWS_AREAS;
export const areaPermission = (area: NewsArea) =>
  `api:internal-news:area:${area}`;
export const newsArea = z.enum(
  Object.keys(NEWS_AREAS) as [NewsArea, ...NewsArea[]],
);
export const newsDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const d = new Date(s + "T12:00:00Z");
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "Fecha inválida");
const fields = z.object({
  text: z.string().trim().min(1, "Escribí la novedad").max(2000),
  type: z.enum(["notice", "task"]),
  areas: z
    .array(newsArea)
    .min(1)
    .max(Object.keys(NEWS_AREAS).length)
    .transform((a) => [...new Set(a)].sort()),
  startsOn: newsDay,
  endsOn: newsDay,
  dateMode: z.enum(["fixed", "arrival"]).default("fixed"),
  reservationId: z.string().trim().min(1).max(180).nullable().default(null),
  roomId: z.string().trim().min(1).max(180).nullable().default(null),
});
const valid = (x: z.infer<typeof fields>) =>
  x.endsOn >= x.startsOn && (x.dateMode !== "arrival" || !!x.reservationId);
export const newsCreate = fields
  .extend({ requestId: z.string().uuid() })
  .strict()
  .refine(valid, "Revisá las fechas y la reserva de llegada");
export const newsEdit = fields
  .extend({ expectedFingerprint: z.string().regex(/^[a-f0-9]{64}$/) })
  .strict()
  .refine(valid, "Revisá las fechas y la reserva de llegada");
export const newsAction = z
  .object({
    action: z.enum(["resolve", "reopen", "withdraw"]),
    expectedFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export const boardInput = z
  .object({
    requestId: z.string().uuid(),
    text: z.string().trim().max(2000),
    endsOn: newsDay.nullable(),
    expectedId: z.string().nullable(),
  })
  .strict();
export type NewsItem = {
  kind: "general" | "alert" | "stay_note";
  id: string;
  text: string;
  type: "notice" | "task" | "board";
  areas: string[];
  startsOn: string;
  endsOn: string | null;
  dateMode: "fixed" | "arrival";
  reservationId: string | null;
  roomId: string | null;
  roomNumber: string | null;
  reservationCode: string | null;
  guestName: string | null;
  stayStatus: string | null;
  isResolved: boolean;
  resolvedBy: string | null;
  resolvedAt: string | null;
  withdrawn: boolean;
  createdBy: string | null;
  createdByName: string | null;
  createdAt: string;
  fingerprint: string;
  canEdit: boolean;
  canComplete: boolean;
  legacy: boolean;
};
export type NewsConfig = {
  areas: NewsArea[];
  today: string;
  canOperate: boolean;
  canLinkReservation: boolean;
};
export function newsBucket(
  i: Pick<
    NewsItem,
    "type" | "startsOn" | "endsOn" | "isResolved" | "withdrawn"
  >,
  day: string,
) {
  if (i.withdrawn || i.isResolved) return "history";
  if (i.startsOn > day) return "upcoming";
  if (i.endsOn && i.endsOn < day)
    return i.type === "task" ? "previous" : "history";
  return "today";
}
const operators: SystemUserRole[] = [
  "admin",
  "manager",
  "reception",
  "jefe_recepcion",
  "housekeeping",
  "ama_de_llaves",
  "restaurant",
  "spa",
  "maintenance",
  "events",
  "comercial",
  "responsable_area",
  "resp_administracion",
  "resp_deposito",
  "custom_rrhh",
];
const rolesByArea: Record<NewsArea, SystemUserRole[]> = {
  reception: ["reception", "jefe_recepcion", "responsable_area"],
  housekeeping: ["housekeeping", "ama_de_llaves"],
  restaurant: ["restaurant"],
  spa: ["spa"],
  maintenance: ["maintenance"],
  events: ["events"],
  commercial: ["comercial"],
  administration: ["resp_administracion"],
  human_resources: ["custom_rrhh"],
  warehouse: ["resp_deposito"],
  security: [],
};
export const NEWS_DEFAULTS: Record<string, SystemUserRole[]> = {
  [NEWS.view]: operators,
  [NEWS.operate]: operators,
  [NEWS.edit]: [
    "admin",
    "manager",
    "jefe_recepcion",
    "ama_de_llaves",
    "responsable_area",
  ],
  ...Object.fromEntries(
    Object.entries(rolesByArea).map(([a, roles]) => [
      areaPermission(a as NewsArea),
      ["admin", "manager", ...roles],
    ]),
  ),
};
export const NEWS_CATALOG = {
  [NEWS.view]: {
    label: "Novedades internas: consultar sin acceso al resto de Hospitalidad",
    section: "API — Novedades internas",
  },
  [NEWS.operate]: {
    label:
      "Crear novedades, actualizar pizarra y marcar tareas hechas en mis áreas",
    section: "API — Novedades internas",
  },
  [NEWS.edit]: {
    label: "Corregir o retirar novedades de otras personas en mis áreas",
    section: "API — Novedades internas",
  },
  ...Object.fromEntries(
    Object.entries(NEWS_AREAS).map(([a, label]) => [
      areaPermission(a as NewsArea),
      {
        label: `Ver novedades del área: ${label}`,
        section: "API — Novedades internas",
      },
    ]),
  ),
};
