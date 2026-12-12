/** Charge annulment is not permission to void payments or fiscal documents. */
export const RESERVATION_CHARGE_TRANSFER_ROLES = ["admin", "manager", "reception"] as const;
export const RESERVATION_CHARGE_VOID_ROLES = [...RESERVATION_CHARGE_TRANSFER_ROLES, "jefe_recepcion", "comercial"] as const;
export const RESTAURANT_ROOM_CHARGE_VOID_ROLES = RESERVATION_CHARGE_VOID_ROLES;

export function canVoidReservationCharge(role: unknown, _category?: unknown): boolean {
  return typeof role === "string" && RESERVATION_CHARGE_VOID_ROLES.some(allowed => allowed === role);
}

export function canTransferReservationCharge(role: unknown): boolean {
  return typeof role === "string" && RESERVATION_CHARGE_TRANSFER_ROLES.some(allowed => allowed === role);
}
