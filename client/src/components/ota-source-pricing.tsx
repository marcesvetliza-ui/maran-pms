import { formatDisplayDate } from "@shared/date-display";
import type {
  OtaSourceAmounts,
  OtaSourceRoomPricing,
} from "@shared/otaSourcePricing";
const price = (cents: number | null, currency: string) =>
  cents === null
    ? "No informado"
    : `${currency} ${new Intl.NumberFormat("es-AR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100)}`;
export function OtaSourcePriceSummary({
  amounts,
  currency,
}: {
  amounts: OtaSourceAmounts;
  currency: string;
}) {
  return (
    <div className="space-y-2">
      <dl className="grid gap-3 sm:grid-cols-3 text-sm">
        <div>
          <dt className="text-muted-foreground">Tarifa neta</dt>
          <dd className="font-medium tabular-nums">
            {price(amounts.netCents, currency)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Impuestos</dt>
          <dd className="font-medium tabular-nums">
            {price(amounts.taxCents, currency)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Total del canal</dt>
          <dd className="font-semibold tabular-nums">
            {price(amounts.totalCents, currency)}
          </dd>
        </div>
      </dl>
      {amounts.roundingCents != null && <p className="text-xs text-muted-foreground">Ajuste por redondeo de tarifas: {price(amounts.roundingCents, currency)}. Ya incluido en el total; no corresponde a un impuesto.</p>}
      {amounts.status !== "reported" && (
        <p className="text-xs text-muted-foreground">
          {amounts.status === "review"
            ? "El desglose recibido requiere revisión; se conserva el total informado."
            : "El canal no informó un desglose completo de tarifa e impuestos."}
        </p>
      )}
    </div>
  );
}
export function OtaSourceRoomPrices({
  room,
  currency,
}: {
  room: OtaSourceRoomPricing;
  currency: string;
}) {
  return (
    <div className="space-y-2 border-t pt-3">
      <OtaSourcePriceSummary amounts={room} currency={currency} />
      {(room.nights.length > 0 || room.taxes.length > 0) && (
        <details className="text-sm">
          <summary className="cursor-pointer text-primary">
            Ver tarifas por día e impuestos
          </summary>
          <div className="mt-2 space-y-2">
            {room.nights.map((n) => (
              <p className="flex flex-wrap justify-between gap-2" key={n.date}>
                <span>{formatDisplayDate(n.date)}</span>
                <span className="tabular-nums">
                  {price(n.amountCents, currency)}
                </span>
              </p>
            ))}
            {room.taxes.map((tax, index) => (
              <p className="text-xs text-muted-foreground" key={index}>
                {tax.name}: {price(tax.amountCents, currency)}
              </p>
            ))}
            <p className="text-xs text-muted-foreground">
              Tarifas diarias recibidas del canal.{" "}
              {room.status === "reported"
                ? "Los impuestos ya se contemplan en el total mostrado."
                : "El desglose requiere revisión."}
            </p>
          </div>
        </details>
      )}
    </div>
  );
}
