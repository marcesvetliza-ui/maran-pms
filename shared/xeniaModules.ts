export const XENIA_MODULE_IDS = ["lodging", "restaurant", "spa", "events", "groups"] as const;
export type XeniaModule = typeof XENIA_MODULE_IDS[number];
export const XENIA_MODULE_LABELS: Record<XeniaModule, string> = {
  lodging: "Alojamiento", restaurant: "Restaurant", spa: "Spa", events: "Eventos", groups: "Grupos",
};
