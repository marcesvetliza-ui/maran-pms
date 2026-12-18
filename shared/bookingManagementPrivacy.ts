/** Management links are bearer credentials. Exclude them from error telemetry. */
export function isBookingManagementLocation(value: unknown): boolean {
  return typeof value === 'string' && /\/(?:api\/public\/booking\/manage|reservar\/gestionar)(?:\/|\?|$)/i.test(value);
}
export function isBookingManagementBreadcrumb(data: Record<string, unknown> | undefined): boolean {
  return !!data && Object.values(data).some(isBookingManagementLocation);
}
