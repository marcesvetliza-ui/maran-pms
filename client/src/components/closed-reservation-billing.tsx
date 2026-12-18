import { useState } from "react";
import { useAuth } from "@/App";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ClosedReservationCorrection } from "./closed-reservation-correction";
import { PostCheckoutConsumption } from "./post-checkout-consumption";
import { PrefacturaDialog } from "./PrefacturaDialog";
import { closedReservationReissueInvoiceId } from "@shared/closedCorrectionPayment";
import type { ReservationWithDetails } from "@shared/schema";

export function ClosedReservationBilling({
  reservation,
  invoices = [],
}: {
  reservation: ReservationWithDetails;
  invoices?: any[];
}) {
  const { hasPermission } = useAuth();
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<"menu" | "consumption">("menu");
  const [correction, setCorrection] = useState(false);
  const [invoice, setInvoice] = useState<"pending" | "consumption" | null>(
    null,
  );
  const [initialInvoiceId, setInitialInvoiceId] = useState<
    number | undefined
  >();
  const reissueInvoiceId = closedReservationReissueInvoiceId(invoices);
  const billing =
    reservation.status === "checked_out" && hasPermission("sidebar:/billing");
  const correct = hasPermission("api:billing:nc-reconciliation");
  const correctionAction = correct && (
    <Button
      type="button"
      variant="outline"
      className={`h-auto min-h-24 whitespace-normal flex-col items-start text-left p-4${reissueInvoiceId ? " border-primary" : ""}`}
      onClick={() => {
        setOpen(false);
        setInitialInvoiceId(reissueInvoiceId || undefined);
        setCorrection(true);
      }}
    >
      <span className="font-semibold">
        {reissueInvoiceId ? "Volver a facturar después de la NC" : "Corregir facturación"}
      </span>
      <span className="text-sm font-normal">
        {reissueInvoiceId
          ? "Elegir empresa, datos fiscales y condición de venta para reemplazar la factura acreditada."
          : "Emitir una NC o volver a facturar eligiendo la condición de venta."}
      </span>
    </Button>
  );
  if (!billing && !correct) return null;
  return (
    <>
      {correct && reissueInvoiceId && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            setInitialInvoiceId(reissueInvoiceId);
            setCorrection(true);
          }}
        >
          Volver a facturar
        </Button>
      )}
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => {
          setSection("menu");
          setOpen(true);
        }}
      >
        Cuenta y facturación
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Cuenta y facturación</DialogTitle>
            <DialogDescription>
              {reservation.guest?.lastName} {reservation.guest?.firstName} ·
              Hab. {reservation.room?.roomNumber} · Estadía cerrada
            </DialogDescription>
          </DialogHeader>
          {section === "menu" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {reissueInvoiceId && correctionAction}
              {billing && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-auto min-h-24 whitespace-normal flex-col items-start text-left p-4"
                  onClick={() => {
                    setOpen(false);
                    setInvoice("pending");
                  }}
                >
                  <span className="font-semibold">
                    {reissueInvoiceId ? "Facturar otros pendientes" : "Facturar pendientes de la estadía"}
                  </span>
                  <span className="text-sm font-normal">
                    Facturar alojamiento y cargos que quedaron sin facturar.
                    Conserva los cobros y el check-out.
                    {reissueInvoiceId && (correct
                      ? " Para reemplazar la factura con NC, usá Volver a facturar."
                      : " Para reemplazar la factura con NC se requiere permiso de corrección fiscal.")}
                  </span>
                </Button>
              )}
              {billing && reservation.status === "checked_out" && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-auto min-h-24 whitespace-normal flex-col items-start text-left p-4"
                  onClick={() => setSection("consumption")}
                >
                  <span className="font-semibold">Consumos posteriores</span>
                  <span className="text-sm font-normal">
                    Agregar consumos, facturarlos y cobrar o enviar a cuenta
                    corriente.
                  </span>
                </Button>
              )}
              {!reissueInvoiceId && correctionAction}
            </div>
          ) : (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSection("menu")}
              >
                Volver a la cuenta
              </Button>
              <PostCheckoutConsumption
                key={reservation.id}
                reservationId={reservation.id}
                onInvoice={() => {
                  setOpen(false);
                  setInvoice("consumption");
                }}
              />
            </>
          )}
        </DialogContent>
      </Dialog>
      {correction && (
        <ClosedReservationCorrection
          key={reservation.id}
          reservationId={reservation.id}
          initialInvoiceId={initialInvoiceId}
          open={correction}
          onOpenChange={setCorrection}
        />
      )}
      {invoice && (
        <PrefacturaDialog
          open
          onClose={() => {
            setSection(invoice === "consumption" ? "consumption" : "menu");
            setInvoice(null);
            setOpen(true);
          }}
          reservationId={reservation.id}
          reservation={reservation}
          mode="billing"
          postCheckoutOnly={invoice === "consumption"}
          closedStayOnly={invoice === "pending"}
        />
      )}
    </>
  );
}
