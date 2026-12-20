/** These are the common PMS reports, enabled independently per Xenia property. */
export const XENIA_COMMERCIAL_REPORTS_RESOURCE = 'sidebar:/reports';
export function commercialReportResource(method: string, path: string): string | undefined {
  if (!['GET', 'HEAD'].includes(method)) return undefined;
  if (/^\/api\/reports\/commercial\/(package-sales|reservation-segments)$/.test(path)) return XENIA_COMMERCIAL_REPORTS_RESOURCE;
  if (/^\/api\/companies\/[^/]+\/commercial-summary$/.test(path)) return 'sidebar:/companies';
}
