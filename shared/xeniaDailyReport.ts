/** Shared PMS report; enabled and authorized independently for each property. */
export const XENIA_DAILY_REPORT_RESOURCE = 'sidebar:/housekeeping-daily-report';
export const XENIA_DAILY_REPORT_PATH = '/api/housekeeping/daily-report';
export function dailyReportRequest(method: string, path: string) {
  return ['GET', 'HEAD'].includes(method) && path === XENIA_DAILY_REPORT_PATH;
}
