import type { ReviewFilters, ReviewItem } from "@shared/reviews";
import { googleFitsReviewFilters, googleReviewAsItem, matchesGoogleReview, mergeReviewPage, type GoogleReviewCoverage } from "@shared/unified-google-reviews";
import type { SurveySector } from "@shared/survey-sectors";
import { getArgentinaOperationalDate } from "../utils/argentinaDateTime";
import { googleReviewSnapshot, selectedGoogleConnectionVersion } from "./googleService";
import { listReviews, reviewAnalyticsRows } from "./service";

export async function unifiedGoogleReviews(filters: ReviewFilters, scope?: SurveySector[]) {
  const empty = { items: [] as ReviewItem[], replaceManual: false, version: null as string | null, coverage: undefined as GoogleReviewCoverage | undefined };
  // A sector-only permission never grants access to the public business profile.
  if (scope || (filters.source && filters.source !== "google_live")) return empty;
  if (!googleFitsReviewFilters(filters)) {
    const version = await selectedGoogleConnectionVersion();
    return { ...empty, replaceManual: !filters.source && !!version };
  }
  const snapshot = await googleReviewSnapshot();
  if (snapshot.state === "not_connected") return filters.source === "google_live"
    ? { ...empty, coverage: { state: "error", message: "Conectá y elegí el perfil en la pestaña Google." } as GoogleReviewCoverage } : empty;
  if (snapshot.state === "error") return { ...empty, replaceManual: !filters.source && !!snapshot.version, coverage: { state: "error", message: snapshot.message } as GoogleReviewCoverage };
  const items = snapshot.reviews.map(review => googleReviewAsItem(review, getArgentinaOperationalDate(review.createdAt)))
    .filter(review => matchesGoogleReview(review, filters));
  return { items, version: snapshot.version, replaceManual: !filters.source, coverage: {
    state: "included", checkedAt: snapshot.checkedAt, count: items.length, manualGoogleSeparate: !filters.source,
  } as GoogleReviewCoverage };
}
export async function listUnifiedReviews(filters: ReviewFilters, page: number, scope?: SurveySector[]) {
  const google = await unifiedGoogleReviews(filters, scope);
  if (!google.coverage || google.coverage.state !== "included") {
    const local = await listReviews(filters, page, undefined, scope, { excludeManualGoogle: google.replaceManual });
    return { ...local, ...(google.coverage ? { google: google.coverage } : {}) };
  }
  const local = await listReviews(filters, 1, undefined, scope, { limit: page * 50, excludeManualGoogle: google.replaceManual });
  if (await selectedGoogleConnectionVersion() !== google.version) {
    const fallback = await listReviews(filters, page, undefined, scope);
    return { ...fallback, google: { state: "error", message: "La conexión de Google cambió. Actualizá la vista." } as GoogleReviewCoverage };
  }
  return { items: mergeReviewPage(local.items, google.items, page), total: local.total + google.items.length, page, pageSize: 50, google: google.coverage };
}
export async function unifiedAnalyticsRows(filters: ReviewFilters, scope?: SurveySector[]) {
  const google = await unifiedGoogleReviews(filters, scope);
  const local = await reviewAnalyticsRows(filters, scope, google.replaceManual);
  if (google.version && await selectedGoogleConnectionVersion() !== google.version) return {
    rows: await reviewAnalyticsRows(filters, scope), google: { state: "error", message: "La conexión de Google cambió. Actualizá la vista." } as GoogleReviewCoverage,
  };
  return { rows: [...local, ...google.items], google: google.coverage };
}
