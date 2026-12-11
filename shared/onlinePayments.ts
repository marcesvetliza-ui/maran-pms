import { z } from "zod";
export const ONLINE_PAYMENT_PERMISSION = "api:online-payments:manage";
export const onlineLinkInput = z
  .object({
    id: z.string().uuid(),
    reservationId: z.string().min(1).max(160),
    amount: z
      .string()
      .regex(/^\d{1,8}(?:\.\d{1,2})?$/)
      .refine((v) => Number(v) > 0 && Number(v) <= 99999999.99),
    expiresAt: z.string().datetime({ offset: true }),
  })
  .strict();
export type OnlineLinkInput = z.infer<typeof onlineLinkInput>;
export type OnlineLink = {
  id: string;
  reservationId: string;
  amount: string;
  expiresAt: string;
  status: string;
  checkoutUrl: string | null;
  message: string | null;
  createdAt: string;
  receipts: Array<{
    id: string;
    status: string;
    posting: string;
    paymentId: string | null;
    message: string | null;
  }>;
};
// A payment already found by the server also resolves a lost creation response,
// even when its historical checkout URL is unavailable. It must not pin the
// reservation form to "Consultar mismo intento" forever.
export function onlineLinkAttemptResolved(link: OnlineLink): boolean {
  return (
    !!link.checkoutUrl || link.status === "failed" || link.receipts.length > 0
  );
}
export const onlineStatusLabels: Record<string, string> = {
  creating: "Preparando enlace",
  uncertain: "Consultar resultado",
  ready: "Enlace listo · Sin pago informado",
  failed: "No se pudo crear",
  expired: "Vencido",
  pending: "Pago pendiente",
  in_process: "Pago en proceso",
  rejected: "Pago rechazado",
  cancelled: "Pago cancelado",
  approved: "Pago aprobado",
  authorized: "Autorizado, pendiente de acreditación",
  refunded: "Pago devuelto",
  charged_back: "Contracargo",
  review: "Requiere revisión",
  posted: "Anticipo registrado",
};
