export type RestaurantEventAttempt = {
  signature: string;
  id: string;
  method: string;
  path: string;
  data: Record<string, any>;
  eventId: string;
  targetName?: string;
};
export type RestaurantEventRecovery = {
  pending: RestaurantEventAttempt[];
  drafts: RestaurantEventAttempt[];
};
export function bookingTarget(attempt: Pick<RestaurantEventAttempt, "path">) {
  return /^\/bookings\/([^/]+)/.exec(attempt.path)?.[1] || null;
}
export function isFinancialAttempt(
  attempt: Pick<RestaurantEventAttempt, "path">,
) {
  return /\/bookings\/[^/]+\/(advances|start|cancel)$/.test(attempt.path);
}
export function attemptTitle(p: RestaurantEventAttempt) {
  if (p.path.endsWith("/advances"))
    return (
      "Anticipo · " +
      new Intl.NumberFormat("es-AR", {
        style: "currency",
        currency: "ARS",
      }).format(Number(p.data.amount || 0))
    );
  if (p.path.endsWith("/start")) return "Iniciar servicio";
  if (p.path.endsWith("/cancel")) return "Cancelar reserva";
  if (p.path.endsWith("/tables")) return "Asignar mesas";
  if (/^\/bookings\//.test(p.path)) return "Editar reserva";
  if (p.path.endsWith("/bookings")) return "Crear reserva";
  return p.method === "PATCH" ? "Editar evento" : "Crear evento";
}
function valid(p: any): p is RestaurantEventAttempt {
  return (
    p &&
    typeof p.id === "string" &&
    typeof p.signature === "string" &&
    typeof p.path === "string" &&
    typeof p.method === "string" &&
    p.data &&
    typeof p.data === "object"
  );
}
export function loadRestaurantRecovery(
  userId: string,
): RestaurantEventRecovery {
  let state: RestaurantEventRecovery = { pending: [], drafts: [] };
  try {
    const v = JSON.parse(
      sessionStorage.getItem("restaurant-event-recovery:v2:" + userId) ||
        "null",
    );
    if (v && Array.isArray(v.pending) && Array.isArray(v.drafts))
      state = {
        pending: v.pending.filter(valid),
        drafts: v.drafts.filter(valid),
      };
  } catch {}
  try {
    const old = JSON.parse(
      sessionStorage.getItem("restaurant-event-pending:" + userId) || "null",
    );
    if (
      valid(old) &&
      ![...state.pending, ...state.drafts].some((p) => p.id === old.id)
    )
      state.pending.push(old);
  } catch {}
  return state;
}
export function saveRestaurantRecovery(
  userId: string,
  state: RestaurantEventRecovery,
) {
  // Write the complete queue before updating the legacy mirror. Never truncate
  // unresolved work or silently drop the original browser payload on migration.
  sessionStorage.setItem(
    "restaurant-event-recovery:v2:" + userId,
    JSON.stringify(state),
  );
  if (state.pending.length)
    sessionStorage.setItem(
      "restaurant-event-pending:" + userId,
      JSON.stringify(state.pending[0]),
    );
  else sessionStorage.removeItem("restaurant-event-pending:" + userId);
}
