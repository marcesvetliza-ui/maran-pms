import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ToastAction } from "@/components/ui/toast";
import { useToast } from "@/hooks/use-toast";
import {
  appliedSpaInvoice,
  SpaReceiptDelivery,
  type SpaDeliveryResult,
} from "@/lib/spa-receipt-delivery";
import type { FundingOperation } from "@/lib/paymentFunding";

export type SpaDelivery = ReturnType<typeof useSpaReceiptDelivery>;
export function useSpaReceiptDelivery(accountId: string) {
  const controller = useMemo(
    () => new SpaReceiptDelivery(accountId),
    [accountId],
  );
  const [result, setResult] = useState<SpaDeliveryResult>();
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  async function complete(
    invoiceId: string,
    options = { pdf: true, print: true },
    retry = false,
  ) {
    setBusy(true);
    try {
      const next = await controller.deliver(invoiceId, options, retry);
      if (!next) return;
      setResult(next);
      if (next.errors.length)
        toast({
          title: "Comprobante emitido · entrega pendiente",
          description: `${next.errors.join(" ")} No vuelvas a emitir ni cobrar.`,
          action: (
            <ToastAction
              altText="Reintentar entrega del mismo comprobante"
              onClick={() => {
                const retryOptions = next.retry ?? options;
                if (retryOptions.print) controller.begin();
                void complete(invoiceId, retryOptions, true);
              }}
            >
              Reintentar entrega
            </ToastAction>
          ),
        });
    } finally {
      setBusy(false);
    }
  }
  return {
    begin: () => {
      setBusy(true);
      controller.begin();
    },
    closeUnused: () => {
      controller.closeUnused();
      setBusy(false);
    },
    complete,
    completeOperation: async (operation: FundingOperation) => {
      const id = appliedSpaInvoice(operation, accountId);
      if (id) await complete(id);
    },
    actions: result && (
      <section
        className="space-y-2 rounded border p-3"
        aria-label="Entrega del comprobante SPA"
      >
        <p className="font-medium">Comprobante emitido</p>
        <p className="text-sm">
          {result.errors.length
            ? result.errors.join(" ")
            : "Se solicitó la descarga del PDF y la impresión de la comanda."}{" "}
          Podés repetir la entrega del mismo comprobante.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              void complete(result.invoiceId, { pdf: true, print: false }, true)
            }
          >
            Descargar PDF {result.fiscal ? "fiscal" : "del comprobante"}
          </Button>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              controller.begin();
              void complete(
                result.invoiceId,
                { pdf: false, print: true },
                true,
              );
            }}
          >
            Reimprimir comanda
          </Button>
        </div>
      </section>
    ),
  };
}
