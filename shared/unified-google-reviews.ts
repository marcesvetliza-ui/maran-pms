import type { ReviewFilters, ReviewItem } from "./reviews";
import type { GoogleReviewPage } from "./google-reviews";

export interface GoogleReviewCoverage {
  state: "included" | "error";
  checkedAt?: string;
  count?: number;
  message?: string;
  manualGoogleSeparate?: boolean;
}
export function googleFitsReviewFilters(f: ReviewFilters) {
  return (!f.source || f.source === "google_live") && (!f.sector || f.sector === "hotel") &&
    f.sectorMode !== "assigned" && f.dateField !== "stay" &&
    !f.surveyKind && !f.area && !f.actionArea && !f.status && !f.room && !f.roomType && !f.channel;
}
export function googleReviewAsItem(review: GoogleReviewPage["reviews"][number], date: string): ReviewItem {
  return {
    id: "google:" + review.id, source: "google_live", guestId: "unlinked", guestName: review.author,
    reservationId: null, roomId: null, roomNumber: null, checkIn: null, checkOut: null, roomType: null, channel: null,
    sector: "hotel", surveyKind: null, reviewDate: date, rating: review.rating, title: null, content: review.comment,
    areaRatings: {}, areaQuestions: {}, areaTextAnswers: {}, notApplicable: [], nps: null, contactRequested: false,
    readAt: null, followupStatus: "new", assignedTo: null, actionAreas: [], surveyResponseId: null, staffResponse: null,
    sentiment: review.rating <= 2 ? "negative" : review.rating >= 4 ? "positive" : "neutral",
    external: { provider: "google", reviewId: review.id, updatedAt: review.updatedAt, reply: review.reply },
  };
}
export function matchesGoogleReview(review: ReviewItem, f: ReviewFilters) {
  if (!googleFitsReviewFilters(f)) return false;
  const normalize = (value: string) => value.toLocaleLowerCase("es-AR");
  return (!f.from || review.reviewDate >= f.from) && (!f.to || review.reviewDate <= f.to) &&
    (!f.rating || review.rating === f.rating) && (!f.sentiment || review.sentiment === f.sentiment) &&
    (!f.search || normalize(review.guestName + " " + review.content).includes(normalize(f.search)));
}
export function mergeReviewPage(local: ReviewItem[], google: ReviewItem[], page: number) {
  return [...local, ...google].sort((a, b) =>
    a.reviewDate === b.reviewDate ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0) : a.reviewDate < b.reviewDate ? 1 : -1,
  ).slice((page - 1) * 50, page * 50);
}
