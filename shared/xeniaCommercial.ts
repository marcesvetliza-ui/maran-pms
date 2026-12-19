/** Property-local validation scope. These are common PMS functions; this flag
 * does not enable fiscal providers or change the central account's authority. */
export const XENIA_COMMERCIAL_RESOURCE_KEYS = [
  'sidebar:/groups', 'sidebar:/companies', 'sidebar:/agencies',
  'sidebar:/presupuestos', 'sidebar:/config/presupuestos', 'sidebar:/admin/cuentas',
  'api:groups:credit-advance',
 'api:account-movements:void', 'api:account-movements:reallocate',
] as const;

export type XeniaCommercialResource = typeof XENIA_COMMERCIAL_RESOURCE_KEYS[number];
export type XeniaPmsCapabilities = { commercialAccounts: boolean };
