/** Property-local validation scope. These are common PMS functions; this flag
 * does not enable fiscal providers or change the central account's authority. */
export const XENIA_COMMERCIAL_RESOURCE_KEYS = [
  'sidebar:/groups', 'sidebar:/companies', 'sidebar:/agencies',
  'sidebar:/presupuestos', 'sidebar:/config/presupuestos', 'sidebar:/admin/cuentas',
  'api:groups:credit-advance',
 'api:account-movements:void', 'api:account-movements:reallocate',
] as const;

export type XeniaCommercialResource = typeof XENIA_COMMERCIAL_RESOURCE_KEYS[number];
export type XeniaPmsCapabilities = { commercialAccounts: boolean; commercialReports?: boolean; commercialFollowup?:boolean; housekeepingDailyReport?: boolean;housekeeping?:boolean;maintenance?:boolean;operationalProfiles?:boolean;assistant?:boolean };

/** Selector pages only need their own entity balances. The accounting page
 * grants access to all entity types; other local roles receive empty arrays. */
export function commercialAccountSummary<T>(summary: {companies:T[];agencies:T[];guests:T[]}, mayRead:(resource:string)=>boolean) {
 const accounting=mayRead('sidebar:/admin/cuentas');
 return {
  companies: accounting||mayRead('sidebar:/companies')?summary.companies:[],
  agencies: accounting||mayRead('sidebar:/agencies')?summary.agencies:[],
  guests: accounting?summary.guests:[],
 };
}
