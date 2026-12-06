import { z } from "zod";
import { NEWS, NEWS_AREAS, areaPermission } from "./internalNews";

// These are existing resource keys, never a second role/permission catalogue.
export const DASHBOARD_CARDS = [
  {
    id: "news",
    label: "Pizarra y novedades",
    description: "Indicaciones y pendientes de tus áreas",
    any: [NEWS.view],
    wide: true,
  },
  {
    id: "restaurant",
    label: "Reservas de Restaurant",
    description: "Reservas del servicio de hoy",
    any: ["sidebar:/restaurant"],
  },
  {
    id: "spa",
    label: "Agenda de SPA",
    description: "Turnos del día",
    any: ["sidebar:/spa"],
  },
  {
    id: "hotel",
    label: "Resumen del hotel",
    description: "Ocupación, disponibilidad, alojados y desayunos",
    any: ["sidebar:/planning", "sidebar:/rooms"],
    wide: true,
  },
  {
    id: "online",
    label: "Reservas online por asignar",
    description: "Bandejas autorizadas de OTA y motor",
    any: ["sidebar:/admin/booking-engine", "api:ota:read"],
    wide: true,
  },
  {
    id: "arrivals",
    label: "Llegadas",
    description: "Ingresos previstos para hoy",
    any: ["sidebar:/check-in"],
  },
  {
    id: "departures",
    label: "Salidas",
    description: "Salidas pendientes",
    any: ["sidebar:/check-out"],
  },
  {
    id: "quick",
    label: "Accesos rápidos",
    description: "Acciones disponibles para tu usuario",
    any: [
      "sidebar:/reservations",
      "sidebar:/check-in",
      "sidebar:/check-out",
      "sidebar:/rooms",
    ],
    wide: true,
  },
  {
    id: "recent",
    label: "Reservas recientes",
    description: "Últimas reservas registradas",
    any: ["sidebar:/reservations"],
  },
  {
    id: "rooms",
    label: "Estado de habitaciones",
    description: "Vista operativa del hotel",
    any: ["sidebar:/rooms"],
  },
  {
    id: "cancelled",
    label: "Anulaciones del día",
    description: "Anulaciones registradas hoy",
    any: ["sidebar:/reservations"],
  },
  {
    id: "alerts",
    label: "Atención operativa",
    description: "Limpieza, mantenimiento y reservas pendientes",
    any: ["sidebar:/planning", "sidebar:/rooms"],
  },
] as const;
export type DashboardCardId = (typeof DASHBOARD_CARDS)[number]["id"];
export type DashboardLayout = {
  version: 1;
  cards: { id: DashboardCardId; visible: boolean }[];
};
const ids = DASHBOARD_CARDS.map((c) => c.id) as [
  DashboardCardId,
  ...DashboardCardId[],
];
export const dashboardLayoutInput = z
  .object({
    version: z.literal(1),
    cards: z
      .array(z.object({ id: z.enum(ids), visible: z.boolean() }).strict())
      .max(ids.length)
      .refine(
        (cards) => new Set(cards.map((c) => c.id)).size === cards.length,
        "Hay tarjetas repetidas",
      ),
  })
  .strict();
export function dashboardCardAllowed(
  id: DashboardCardId,
  can: (key: string) => boolean,
) {
  if (!can("sidebar:/")) return false;
  const card = DASHBOARD_CARDS.find((c) => c.id === id);
  if (!card || !card.any.some(can)) return false;
  return (
    id !== "news" ||
    Object.keys(NEWS_AREAS).some((a) =>
      can(areaPermission(a as keyof typeof NEWS_AREAS)),
    )
  );
}
export function dashboardLayout(
  saved: unknown,
  role: string,
  can: (key: string) => boolean,
): DashboardLayout {
  const allowed = DASHBOARD_CARDS.filter((c) =>
    dashboardCardAllowed(c.id, can),
  );
  const serviceOnly = !allowed.some((c) =>
    ["hotel", "arrivals", "departures", "recent"].includes(c.id),
  );
  const focus =
    role === "restaurant" ||
    (serviceOnly &&
      allowed.some((c) => c.id === "restaurant") &&
      !allowed.some((c) => c.id === "spa"))
      ? "restaurant"
      : role === "spa" ||
          (serviceOnly &&
            allowed.some((c) => c.id === "spa") &&
            !allowed.some((c) => c.id === "restaurant"))
        ? "spa"
        : "general";
  const preferred: DashboardCardId[] =
    focus === "restaurant"
      ? ["news", "restaurant", "quick"]
      : focus === "spa"
        ? ["news", "spa", "quick"]
        : ["news", "hotel", "online", "arrivals", "departures", "quick"];
  const defaults = [...preferred, ...allowed.map((c) => c.id)].filter(
    (id, i, all) => all.indexOf(id) === i && allowed.some((c) => c.id === id),
  );
  const parsed = dashboardLayoutInput.safeParse(saved);
  const cards = parsed.success
    ? parsed.data.cards.filter((c) => allowed.some((a) => a.id === c.id))
    : [];
  for (const id of defaults)
    if (!cards.some((c) => c.id === id))
      cards.push({
        id,
        visible:
          focus !== "general"
            ? preferred.includes(id)
            : !["restaurant", "spa"].includes(id),
      });
  return { version: 1, cards };
}
