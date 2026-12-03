import type { OtaAgencyOrigin } from '@shared/otaAgencyOrigin';

export function OtaAgencyOriginSummary({ origin }: { origin?: OtaAgencyOrigin | null }) {
  if (!origin) return null;
  return <section aria-label="Origen comercial de la reserva" data-testid="ota-agency-origin" className="rounded-md border bg-muted/20 p-3 space-y-1 text-sm">
    <p><span className="font-medium">Origen:</span> Agencia de viajes</p>
    <p><span className="font-medium">Agencia de origen:</span> {origin.agencyName || origin.channel}</p>
    {origin.agencyName && <p className="text-xs text-muted-foreground">Canal: {origin.channel}</p>}
    {!origin.agencyId && <p className="text-xs text-amber-800 dark:text-amber-300">El canal está identificado; falta vincular su ficha de agencia en Canales OTAs.</p>}
    <p className="text-xs text-muted-foreground">La agencia de origen identifica quién trajo la reserva. El responsable del pago se elige al cobrar o facturar.</p>
  </section>;
}
