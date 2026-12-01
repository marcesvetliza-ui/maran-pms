import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type {
  OperationalCheckoutRequest,
  OperationalCheckoutReview,
} from "@shared/operationalCheckout";
import { apiRequest } from "@/lib/queryClient";
import { formatDateAR } from "@/lib/utils";
import { Button } from "./ui/button";

export function OperationalCheckoutConfirmation({
  reservationId,
  onComplete,
  acquire,
  release,
  disabled = false,
  onFiscalReview,
  fiscalWarning = false,
}: {
  reservationId: string;
  onComplete: () => void | Promise<void>;
  acquire: () => boolean;
  release: () => void;
  disabled?: boolean;
  onFiscalReview?: (pending: boolean) => void;
  fiscalWarning?: boolean;
}) {
  const active = useRef(true),
    held = useRef(false),
    attempt = useRef<OperationalCheckoutRequest | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const review = useQuery<OperationalCheckoutReview>({
    queryKey: ["operational-checkout", reservationId],
    staleTime: 0,
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      const data = await (
        await apiRequest(
          "GET",
          `/api/reservations/${reservationId}/operational-checkout`,
        )
      ).json();
      if (
        data.reservationId !== reservationId ||
        !/^-?\d+\.\d{2}$/.test(data.balance)
      )
        throw new Error(
          "No se pudo verificar el saldo para confirmar la salida.",
        );
      return data;
    },
  });
  const close = useMutation({
    mutationFn: async () => {
      if (!review.data || !acquire())
        throw new Error("Esperá a que termine la operación en curso.");
      held.current = true;
      setError("");
      attempt.current ??= {
        operationId: crypto.randomUUID(),
        expectedBalance: review.data.balance,
        expectedScheduledDeparture: review.data.scheduledDeparture,
        acknowledgeBalance: true,
        acknowledgeEarlyDeparture: review.data.earlyDeparture,
      };
      return (
        await apiRequest(
          "POST",
          `/api/reservations/${reservationId}/operational-checkout`,
          attempt.current,
        )
      ).json();
    },
    onSuccess: async () => {
      if (active.current) await onComplete();
    },
    onError: (failure) => {
      if (!active.current) return;
      let message = failure.message;
      try {
        const body = JSON.parse(message.replace(/^\d+:\s*/, ""));
        message = body.error || message;
        if (body.notApplied) {
          attempt.current = null;
          void review.refetch();
        }
      } catch {}
      setError(message);
    },
    onSettled: () => {
      if (held.current) {
        held.current = false;
        release();
      }
    },
  });
  const data = review.data;
  useEffect(() => {
    if (data) onFiscalReview?.(data.pendingFiscal);
  }, [data?.pendingFiscal]);
  return (
    <section
      aria-label="Salida conservando la cuenta"
      className="space-y-3 rounded-md border p-3"
    >
      {review.isPending && (
        <p role="status">Verificando la cuenta para registrar la salida…</p>
      )}
      {review.isError && (
        <p role="alert">
          No se pudo verificar el saldo.{" "}
          <Button
            variant="outline"
            size="sm"
            onClick={() => void review.refetch()}
          >
            Volver a consultar
          </Button>
        </p>
      )}
      {data && (
        <>
          <p>
            {Number(data.balance) > 0 ? (
              <>
                Quedarán{" "}
                <strong>
                  $
                  {Number(data.balance).toLocaleString("es-AR", {
                    minimumFractionDigits: 2,
                  })}
                </strong>{" "}
                pendientes en el folio para cobrar después.
              </>
            ) : Number(data.balance) < 0 ? (
              "El saldo a favor se conserva en la cuenta."
            ) : (
              "La cuenta no tiene saldo por cobrar."
            )}
          </p>
          {data.earlyDeparture && (
            <p>
              Salida anticipada. La salida programada era{" "}
              {formatDateAR(data.scheduledDeparture)}. Se conserva la noche o
              las noches contratadas y su importe.
            </p>
          )}
          {(data.pendingFiscal || fiscalWarning) && (
            <p role="status">
              Quedan comprobantes o conciliaciones fiscales pendientes. Se
              conservan para continuar su gestión después de la salida.
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            Se libera la habitación y se registra la salida. El alojamiento, los
            pagos y los comprobantes se conservan; este cierre no realiza
            cobros, devoluciones ni compensaciones.
          </p>
        </>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <Button
        className="w-full"
        disabled={
          !data ||
          review.isError ||
          review.isFetching ||
          close.isPending ||
          disabled
        }
        onClick={() => close.mutate()}
        data-testid="confirm-operational-checkout"
      >
        {close.isPending
          ? "Registrando salida…"
          : data && Number(data.balance) > 0
            ? "Confirmar check-out y dejar saldo pendiente"
            : "Confirmar check-out conservando la cuenta"}
      </Button>
    </section>
  );
}
