export type BookingInboxView = 'all' | 'pending' | 'assigned' | 'cancelled';
export type BookingOriginalRequest = {
  version: 1;
  guest: { firstName: string; lastName: string; email: string; phone: string | null; documentType: string | null; documentNumber: string | null; nationality: string | null };
  stay: { checkIn: string; checkOut: string; nights: number; adults: number; children: number; childrenAges: number[] };
  category: { id: string; name: string };
  ratePlan: { id: string; name: string | null };
  totalAmount: string;
  currency: string;
  notes: string | null;
  bedPreference: string | null;
};
export type BookingInboxRow = {
  key: string; reservationId: string | null; receiptId: string | null; reservationCode: string;
  receivedAt: string; status: string; classification: Exclude<BookingInboxView, 'all'> | 'unlinked';
  firstName: string; lastName: string; email: string | null; phone: string | null;
  checkIn: string; checkOut: string; nights: number; numberOfGuests: number;
  roomId: string | null; roomNumber: string | null; roomTypeId: string | null;
  categoryName: string | null; requestedCategoryName: string | null;
  totalAmount: string | null; receivedAmount: string | null; currency: string; hasOriginal: boolean;
};
export type BookingInboxPage = { items: BookingInboxRow[]; counts: Record<BookingInboxView, number>; total: number; page: number; pageSize: number };
export type BookingInboxDetail = {
  reservation: BookingInboxRow;
  original: BookingOriginalRequest | null;
  current: { guestName: string; email: string | null; phone: string | null; notes: string | null; bedPreference: string | null } | null;
  history: { id: number; occurredAt: string; actor: string; type: string; description: string }[];
};
