/** Maran's real-money integration must not start in Xenia's explicit pilot
 * profile, even though both deployments use NODE_ENV=production. */
export function onlinePaymentsAvailable() {
  const node = process.env.NODE_ENV;
  const profile = process.env.APP_ENV?.trim().toLowerCase();
  if (
    profile &&
    profile !== "production" &&
    !(node === "test" && profile === "test")
  )
    return false;
  return node === "production" || node === "test";
}
export const realPaymentRequestsAllowed = () =>
  process.env.NODE_ENV === "production" && onlinePaymentsAvailable();
