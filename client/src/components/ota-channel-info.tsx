import type { OtaChannelInfo } from "@shared/otaChannelInfo";
import { otaPaymentTypes } from "@shared/otaChannelInfo";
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
          <dt className="text-muted-foreground">Forma de pago informada</dt>
          <dd className="font-medium">
            {information.paymentType
              ? otaPaymentTypes[information.paymentType]
              : "Sin dato disponible"}
          </dd>
        </div>
      </dl>
      {(information.paymentCollect || information.paymentType) && (
        <p className="text-xs text-muted-foreground">
          Información del canal. El pago registrado y el saldo se consultan en
          el folio de la reserva.
        </p>
      )}
    </section>
  );
}
