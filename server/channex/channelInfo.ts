import { channelSourcePricing } from "./sourcePricing";
import type { OtaChannelInfo } from "@shared/otaChannelInfo";
import { otaAgencyChannel } from "@shared/otaAgencyOrigin";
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
  const normalized = (value: unknown) =>
    typeof value === "string"
      ? value.trim().toLowerCase().replace(/[ -]+/g, "_")
      : null;
  // Explicit metadata only: collector and card instrument cannot establish these modalities.
  const modality = [meta.payment_type, a.payment_type]
    .map(normalized)
    .find((v) => ["prepaid", "prepago", "pay_at_property"].includes(v || ""));
  const bookingPayment =
    modality === "prepaid" || modality === "prepago"
      ? "prepaid"
      : modality === "pay_at_property"
        ? "pay_at_property"
        : null;
  const hotel = normalized(
    meta.payment_to_hotel ??
      a.payment_to_hotel ??
      meta.payment_to_property ??
      a.payment_to_property,
  );
  const hotelPayment =
    hotel === "current_account" || hotel === "cuenta_corriente"
      ? "current_account"
      : hotel === "bank_transfer" ||
          hotel === "virtual_card" ||
          hotel === "cash"
        ? hotel
        : null;
  const pricing = channelSourcePricing(payload);
  // Despegar's confirmed source uses meta.confirmation_id for its PNR.
  // Other channels may use that identifier differently; keep this fallback scoped.
  const despegarConfirmation = otaAgencyChannel(a.ota_name)?.key === "despegar"
    ? meta.confirmation_id : null;
  const confirmationPnr = typeof despegarConfirmation === "number" && Number.isSafeInteger(despegarConfirmation) && despegarConfirmation > 0
    ? String(despegarConfirmation) : despegarConfirmation;
  return {
    ...(bookingPayment ? { bookingPayment } : {}),
    ...(hotelPayment ? { hotelPayment } : {}),
    ...(pricing ? { pricing } : {}),
    reference: reference(a.ota_reservation_code),
    pnr: reference(meta.pnr) || reference(a.pnr) || reference(confirmationPnr),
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
