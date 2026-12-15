export interface GoogleReviewStatus {
  ready: boolean;
  setupMessage: string | null;
  connected: boolean;
  location: { name: string; title: string; account: string } | null;
  connectedAt: string | null;
  lastCheckedAt: string | null;
}
export interface GoogleReviewPage {
  reviews: {
    id: string;
    author: string;
    rating: number;
    comment: string;
    createdAt: string;
    updatedAt: string;
    reply: string | null;
  }[];
  totalReviewCount?: number;
  averageRating?: number;
  nextPageToken?: string;
  location: { name: string; title: string };
  checkedAt: string;
}
