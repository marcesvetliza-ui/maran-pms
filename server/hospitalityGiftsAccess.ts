/** Keep the general audit browser from bypassing the private gifts permission. */
export function visibleHospitalityGiftAudit<
  T extends { module: string | null },
>(logs: T[], canManageGifts: boolean): T[] {
  return canManageGifts
    ? logs
    : logs.filter((log) => log.module !== "hospitality_gifts");
}
