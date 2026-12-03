import { Button } from "@/components/ui/button";
import type { useRegisteredAdvanceInvoiceRecovery } from "@/hooks/use-registered-advance-invoice-recovery";

export function RegisteredAdvanceInvoiceStatus({
  recovery,
}: {
  recovery: ReturnType<typeof useRegisteredAdvanceInvoiceRecovery>;
}) {
  if (!recovery.active) return null;
  const { review, busy, error } = recovery;
  if (!busy && !error && review?.state === "ready" && !review.rejection)
    return null;
  return (
    <div
      role="status"
      className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100 space-y-2"
      data-testid="advance-invoice-status"
    >
      {busy && (
        <p>
          Verificando el estado fiscal del anticipo. El pago ya registrado se
          conserva.
        </p>
      )}
      {review?.rejection && (
        <>
          <p className="font-medium">
            Respuesta de ARCA
            {review.rejection.environment === "homologacion"
              ? " · Homologación (pruebas)"
              : review.rejection.environment === "produccion"
                ? " · Producción"
                : ""}
          </p>
          <p>{review.rejection.original}</p>
          <p>{review.rejection.explanation}</p>
        </>
      )}
      {!busy && review?.state === "ready" && review.rejection && (
        <p>
          Se verificó que ARCA no autorizó el intento anterior. Podés revisar
          los datos y emitir; el pago no se vuelve a registrar.
        </p>
      )}
      {!busy && review?.message && <p>{review.message}</p>}
      {!busy && review?.state === "issued" && (
        <p>
          La factura ya está autorizada. Se conserva ese comprobante sin volver
          a emitir.
        </p>
      )}
      {error && <p>{error}</p>}
      {!busy &&
        (error ||
          review?.state === "pending" ||
          review?.state === "rejected") && (
          <Button size="sm" variant="outline" onClick={recovery.refresh}>
            Volver a verificar
          </Button>
        )}
    </div>
  );
}
