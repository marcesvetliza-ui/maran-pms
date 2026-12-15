/** OAuth codes and review bodies must not enter error-report request payloads. */
export function redactGoogleReviewEvent<
  T extends { request?: { url?: string } },
>(event: T): T {
  const raw = event.request?.url;
  if (raw && /\/api\/reviews\/google(?:\/|\?|$)/.test(raw)) {
    event.request = { url: raw.split("?")[0].split("#")[0] };
  }
  return event;
}
export function isGoogleReviewBreadcrumb(
  data: Record<string, unknown> | undefined,
) {
  const url = data?.url;
  return (
    typeof url === "string" &&
    (/\/api\/reviews\/google(?:\/|\?|$)/.test(url) ||
      /^https:\/\/(?:oauth2|mybusiness|mybusinessaccountmanagement|mybusinessbusinessinformation)\.googleapis\.com\//.test(
        url,
      ))
  );
}
