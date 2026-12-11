import { z } from "zod";

export const ONLINE_PAYMENT_INBOX_PERMISSION = "api:online-payments:read";
export const ONLINE_PAYMENT_INBOX_MENU = "sidebar:/admin/online-payments";
export const registrationLabels = {
  registered: "Registrado en PMS",
  approved_pending: "Aprobado · Registro pendiente",
  review: "Requiere revisión",
  annulled: "Cobro anulado en PMS",
  not_registered: "Sin anticipo registrado",
  no_payment: "Sin pago informado",
} as const;
export type PaymentRegistration = keyof typeof registrationLabels;
export const movementProviderLabels = {
  approved: "Aprobado",
  pending: "Pendiente",
  in_process: "En proceso",
  authorized: "Autorizado · Sin acreditación",
  rejected: "Rechazado",
  cancelled: "Cancelado",
  refunded: "Devuelto",
  charged_back: "Contracargo",
  unknown: "Estado desconocido",
  no_payment: "Sin pago informado",
} as const;
export const onlineMovementFilters = z
  .object({
    from: z.string().date().optional(),
    to: z.string().date().optional(),
    search: z.string().trim().max(160).default(""),
    provider: z
      .enum([
        "all",
        "approved",
        "pending",
        "in_process",
        "authorized",
        "rejected",
        "cancelled",
        "refunded",
        "charged_back",
        "unknown",
        "no_payment",
      ])
      .default("all"),
    registration: z
      .enum([
        "all",
        "registered",
        "approved_pending",
        "review",
        "annulled",
        "not_registered",
        "no_payment",
      ])
      .default("all"),
    page: z.coerce.number().int().min(1).max(100000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
  })
  .strict()
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    message: "El rango de fechas no es válido.",
  });
export type OnlineMovementFilters = z.infer<typeof onlineMovementFilters>;
export type OnlinePaymentMovement = {
  rowId: string;
  linkId: string;
  reservationId: string;
  reservationCode: string;
  guestName: string;
  reservationStatus: string;
  date: string;
  createdAt: string;
  expiresAt: string;
  linkStatus: string;
  expectedAmount: string;
  providerPaymentId: string | null;
  providerStatus: string;
  providerAmount: string | null;
  providerCurrency: string | null;
  approvedAt: string | null;
  registration: PaymentRegistration;
  paymentId: string | null;
  registeredAmount: string | null;
  message: string | null;
};
export type OnlinePaymentMovements = {
  rows: OnlinePaymentMovement[];
  total: number;
  summary: {
    registeredAmount: string;
    registeredCount: number;
    approvedPending: number;
    review: number;
    withoutPayment: number;
  };
};
