import type { OtaChannelInfo } from "@shared/otaChannelInfo";
const reference = (v: unknown) =>
  typeof v === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9._\/-]{0,159}$/.test(v.trim()) &&
  !["redacted"].includes(v.trim().toLowerCase())
    ? v.trim()
    : null;
/** Read only explicit fields. An OTA reference or Channex UUID is not evidence of a PNR.
 * Payment collection describes who collects, never whether a payment was settled. */
export function channelInfo(payload: any): OtaChannelInfo {
  const a = payload?.attributes || {},
    meta = a.meta || {};
  const collect = a.payment_collect,
    type = a.payment_type;
  return {
    reference: reference(a.ota_reservation_code),
    pnr: reference(meta.pnr) || reference(a.pnr),
    paymentCollect:
      collect === "ota" || collect === "property" ? collect : null,
    paymentType:
      type === "credit_card" ||
      type === "bank_transfer" ||
      type === "cash" ||
      type === "virtual_card"
        ? type
        : null,
  };
}
