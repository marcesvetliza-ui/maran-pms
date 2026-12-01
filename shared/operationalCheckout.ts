export type OperationalCheckoutReview = {
  reservationId: string;
  status: string;
  scheduledDeparture: string;
  departureDate: string;
  earlyDeparture: boolean;
  balance: string;
  pendingFiscal: boolean;
  groupId: string | null;
};

export type OperationalCheckoutRequest = {
  operationId: string;
  expectedBalance: string;
  expectedScheduledDeparture: string;
  acknowledgeBalance: true;
  acknowledgeEarlyDeparture: boolean;
};
