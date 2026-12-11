import type { OtaChannelInfo } from "@shared/otaChannelInfo";
import { OtaSourcePriceSummary } from "./ota-source-pricing";
import {
  otaBookingPaymentLabels,
  otaHotelPaymentLabels,
  otaPaymentTypes,
} from "@shared/otaChannelInfo";
export function OtaChannelInfoSummary({
  information,
  channel,
}: {
  information: OtaChannelInfo | null | undefined;
  channel?: string | null;
}) {
  if (!information) return null;
  return (
    <section
      aria-label="Referencia y pago informados por el canal"
      className="min-w-0 rounded-lg border p-4 space-y-3"
    >
      <h3 className="font-semibold">Referencia y pago del canal</h3>
      <dl className="grid min-w-0 gap-3 sm:grid-cols-2 text-sm">
        <div className="min-w-0">
          <dt className="text-muted-foreground">Referencia del canal</dt>
          <dd className="break-all font-medium">
            {information.reference || "Sin dato disponible"}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted-foreground">PNR / localizador</dt>
          <dd className="break-all font-medium">
            {information.pnr || "No disponible en los datos consultados"}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted-foreground">Cobro a cargo de</dt>
          <dd className="font-medium">
            {information.paymentCollect === "ota"
              ? channel || "La plataforma"
              : information.paymentCollect === "property"
                ? "El alojamiento"
                : "Sin dato disponible"}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted-foreground">
            Instrumento de pago informado
          </dt>
          <dd className="font-medium">
            {information.paymentType
              ? otaPaymentTypes[information.paymentType]
              : "Sin dato disponible"}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Forma de pago de la reserva</dt>
          <dd className="font-medium">
            {information.bookingPayment
              ? otaBookingPaymentLabels[information.bookingPayment]
              : "No informado"}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Pago al alojamiento</dt>
          <dd className="font-medium">
            {information.hotelPayment
              ? otaHotelPaymentLabels[information.hotelPayment]
              : "No informado"}
          </dd>
        </div>
      </dl>
      <div className="border-t pt-3">
        <h4 className="mb-3 font-medium">Importes originales del canal</h4>
        <OtaSourcePriceSummary
          amounts={
            information.pricing ?? {
              totalCents: null,
              netCents: null,
              taxCents: null,
              status: "incomplete",
            }
          }
          currency={information.pricing?.currency ?? ""}
        />
      </div>
      {(information.paymentCollect ||
        information.paymentType ||
        information.bookingPayment ||
        information.hotelPayment) && (
        <p className="text-xs text-muted-foreground">
          Información del canal. El pago registrado y el saldo se consultan en
          el folio de la reserva.
        </p>
      )}
    </section>
  );
}
