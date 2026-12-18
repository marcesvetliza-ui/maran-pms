import type { ReservationWithDetails } from "./schema";

export type GuestHistoryDocument = {
  id: number;
  reservationId: string;
  type: string;
  pointOfSale: number;
  number: number;
  date: string;
  recipient: string;
  amount: string;
  status: string;
  originalInvoiceId: number | null;
};

export type GuestHistory = {
  reservations: ReservationWithDetails[];
  documents: GuestHistoryDocument[];
};
