import { useEffect, useState } from "react";
import { apiRequest, parseApiError } from "@/lib/queryClient";
import type { RegisteredAdvanceInvoiceReview } from "@shared/registeredAdvanceInvoice";

type Recovery = {
  key: string;
  busy: boolean;
  review?: RegisteredAdvanceInvoiceReview;
  error?: string;
  linkedInvoice?: RegisteredAdvanceInvoiceReview["invoice"];
};

/** Only verifies a rejected fiscal result and links an already issued invoice.
 * Opening this form never requests a CAE, creates a payment or changes a CUIT. */
export function useRegisteredAdvanceInvoiceRecovery(
  open: boolean,
  reservationId?: string,
  paymentId?: string,
) {
  const key =
    open && reservationId && paymentId
      ? JSON.stringify([reservationId, paymentId])
      : "";
  const [revision, setRevision] = useState(0);
  const [saved, setSaved] = useState<Recovery>({ key: "", busy: false });
  useEffect(() => {
    if (!key) {
      setSaved({ key: "", busy: false });
      return;
    }
    let cancelled = false;
    setSaved({ key, busy: true });
    const path = `/api/reservations/${reservationId}/payments/${paymentId}/invoice-review`;
    const read = async (): Promise<RegisteredAdvanceInvoiceReview> => {
      const review = await (await apiRequest("GET", path)).json();
      if (
        review.reservationId !== reservationId ||
        review.paymentId !== paymentId
      )
        throw new Error(
          "La respuesta no corresponde a este anticipo. Actualizá la pantalla.",
        );
      return review;
    };
    void (async () => {
      let review: RegisteredAdvanceInvoiceReview | undefined;
      try {
        review = await read();
        if (cancelled) return;
        setSaved({ key, busy: true, review });
        if (
          review.state === "rejected" &&
          review.canVerifyRejection &&
          review.operationId
        ) {
          try {
            await apiRequest(
              "POST",
              `/api/billing/reservations/${reservationId}/operations/${review.operationId}/correct-reception`,
              {},
            );
          } catch (error) {
            // Another browser may have completed this exact verification.
            const current = await read();
            if (!["ready", "issued"].includes(current.state)) throw error;
          }
          if (cancelled) return;
          review = await read();
        }
        if (cancelled) return;
        if (review.state === "issued" && review.invoice) {
          await apiRequest("PATCH", `/api/payments/${paymentId}/invoice`, {
            invoiceData: review.invoice,
          });
          if (!cancelled)
            setSaved({
              key,
              busy: false,
              review,
              linkedInvoice: review.invoice,
            });
        } else {
          setSaved({ key, busy: false, review });
        }
      } catch (error) {
        if (!cancelled)
          setSaved({ key, busy: false, review, error: parseApiError(error) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [key, revision, reservationId, paymentId]);
  const current: Recovery =
    key && saved.key !== key ? { key, busy: true } : saved;
  return {
    ...current,
    active: !!key,
    blocksEmission:
      !!key &&
      (current.busy || !!current.error || current.review?.state !== "ready"),
    refresh: () => setRevision((value) => value + 1),
  };
}
