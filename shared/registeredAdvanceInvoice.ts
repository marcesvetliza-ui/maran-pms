import type { ArcaRejectionDetail } from "./arcaRejection";

export type RegisteredAdvanceInvoiceReview = {
  reservationId: string;
  paymentId: string;
  state: "ready" | "rejected" | "pending" | "issued" | "review";
  operationId: string | null;
  canVerifyRejection: boolean;
  rejection: ArcaRejectionDetail | null;
  message?: string;
  invoice?: {
    id: number;
    tipo_comprobante: string;
    punto_venta: number;
    numero: number;
    cae: string | null;
  };
};
