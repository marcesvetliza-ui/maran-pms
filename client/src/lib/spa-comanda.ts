import type {
  SpaAppointment,
  SpaTreatment,
  SpaCabin,
  SpaProfessional,
} from "@shared/schema";
import { format } from "date-fns";
import { es } from "date-fns/locale";
import { fmtMoney } from "@/lib/utils";
import { formatHotelDateTime } from "@/lib/hotelTime";

export type SpaComandaInput = {
  apt: Pick<
    SpaAppointment,
    | "id"
    | "treatmentId"
    | "cabinId"
    | "professionalId"
    | "guestName"
    | "guestLastName"
    | "guestPhone"
    | "appointmentDate"
    | "startTime"
    | "endTime"
    | "notes"
  >;
  treatments: Pick<SpaTreatment, "id" | "name" | "price" | "durationMinutes">[];
  cabins: Pick<SpaCabin, "id" | "name">[];
  professionals: Pick<SpaProfessional, "id" | "name" | "lastName">[];
  printWindow?: Window | null;
  delivery?: {
    invoiceId: string;
    reference: string;
    total: string;
    fiscal: boolean;
  };
};

export function printSpaComanda({
  apt,
  treatments,
  cabins,
  professionals,
  printWindow = window.open("", "_blank"),
  delivery,
}: SpaComandaInput) {
  const treatment = treatments.find((t) => t.id === apt.treatmentId);
  const cabin = cabins.find((c) => c.id === apt.cabinId);
  const professional = professionals.find((p) => p.id === apt.professionalId);
  if (!printWindow) return;

  const esc = (str: string) => {
    const d = printWindow.document.createElement("div");
    d.textContent = str;
    return d.innerHTML;
  };

  const clientName = `${apt.guestName} ${apt.guestLastName || ""}`.trim();
  const aptDate = apt.appointmentDate.split("-").map(Number);
  const dateLabel = format(
    new Date(aptDate[0], aptDate[1] - 1, aptDate[2]),
    "dd/MM/yyyy",
    { locale: es },
  );
  const dayLabel = format(
    new Date(aptDate[0], aptDate[1] - 1, aptDate[2]),
    "EEEE",
    { locale: es },
  );
  const timeRange = `${apt.startTime} - ${apt.endTime}`;
  const treatmentName = treatment?.name || "N/A";
  const duration = treatment ? `${treatment.durationMinutes} min` : "";
  const cabinName = cabin?.name || "N/A";
  const profName = professional
    ? `${professional.name} ${professional.lastName || ""}`.trim()
    : "";
  const price = delivery
    ? `$${fmtMoney(delivery.total)}`
    : treatment
      ? `$${fmtMoney(treatment.price)}`
      : "$0";
  const notes = apt.notes || "";
  const now = formatHotelDateTime(new Date());

  const buildCopy = (copyLabel: string, withSignature: boolean) => `
      <div class="copy">
        <div class="header">
          <div class="hotel">MARAN SUITES &amp; TOWERS</div>
          <div class="spa-title">★ SPA ★</div>
          <div class="copy-label">${esc(copyLabel)}</div>
          ${delivery ? `<div class="small center">DOCUMENTO NO FISCAL</div><div class="small center">Ref. ${esc(delivery.reference)}</div>` : ""}
        </div>
        <div class="divider">================================</div>
        <div class="row"><span class="lbl">COMANDA N°:</span> <span>${esc(apt.id.slice(-6).toUpperCase())}</span></div>
        <div class="row"><span class="lbl">EMITIDA:</span> <span>${esc(now)}</span></div>
        <div class="divider">--------------------------------</div>
        <div class="section-title">CLIENTE</div>
        <div class="row-full">${esc(clientName)}</div>
        ${apt.guestPhone ? `<div class="row-full">Tel: ${esc(apt.guestPhone)}</div>` : ""}
        <div class="divider">--------------------------------</div>
        <div class="section-title">SERVICIO</div>
        <div class="row-full big">${esc(treatmentName)}</div>
        ${duration ? `<div class="row-full small">Duración: ${esc(duration)}</div>` : ""}
        <div class="divider">--------------------------------</div>
        <div class="section-title">TURNO</div>
        <div class="row"><span class="lbl">Día:</span> <span>${esc(dayLabel.charAt(0).toUpperCase() + dayLabel.slice(1))}</span></div>
        <div class="row"><span class="lbl">Fecha:</span> <span>${esc(dateLabel)}</span></div>
        <div class="row"><span class="lbl">Horario:</span> <span>${esc(timeRange)}</span></div>
        <div class="row"><span class="lbl">Gabinete:</span> <span>${esc(cabinName)}</span></div>
        ${profName ? `<div class="row"><span class="lbl">Prof.:</span> <span>${esc(profName)}</span></div>` : ""}
        <div class="divider">--------------------------------</div>
        <div class="row price-row"><span class="lbl">TOTAL:</span> <span class="price">${esc(price)}</span></div>
        ${notes ? `<div class="divider">--------------------------------</div><div class="section-title">OBSERVACIONES</div><div class="row-full small">${esc(notes)}</div>` : ""}
        <div class="divider">================================</div>
        ${
          withSignature
            ? `
          <div class="signature-area">
            <div class="small center">Firma y aclaración del cliente</div>
            <div class="signature-line"></div>
            <div class="small center">Acepto las condiciones del servicio</div>
            <div class="small center mt4">Cancelaciones: 2 hs. de anticipación</div>
          </div>
        `
            : `
          <div class="footer-note">¡Gracias por elegirnos!</div>
          <div class="small center">Consultas: Recepción</div>
        `
        }
      </div>`;

  printWindow.document.write(`<!DOCTYPE html>
<html><head><meta charset="UTF-8"><title>Comanda SPA</title>
<style>
  @page { margin: 4mm; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Courier New', Courier, monospace; font-size: 11px; width: 72mm; margin: 0 auto; color: #000; background: #fff; }
  .copy { width: 100%; padding: 4px 2px; }
  .header { text-align: center; margin-bottom: 4px; }
  .hotel { font-size: 13px; font-weight: bold; letter-spacing: 1px; }
  .spa-title { font-size: 12px; font-weight: bold; margin: 2px 0; }
  .copy-label { font-size: 10px; border: 1px solid #000; display: inline-block; padding: 1px 8px; margin-top: 3px; letter-spacing: 1px; }
  .divider { text-align: center; font-size: 10px; color: #555; margin: 3px 0; letter-spacing: 1px; white-space: nowrap; overflow: hidden; }
  .section-title { font-weight: bold; font-size: 10px; text-transform: uppercase; letter-spacing: 1px; margin: 2px 0 1px 0; }
  .row { display: flex; justify-content: space-between; gap: 4px; margin: 1px 0; }
  .row-full { margin: 1px 0; }
  .lbl { font-weight: bold; white-space: nowrap; }
  .big { font-size: 12px; font-weight: bold; }
  .small { font-size: 9px; color: #444; }
  .center { text-align: center; }
  .price-row { font-size: 13px; font-weight: bold; margin: 2px 0; }
  .price { font-size: 14px; font-weight: bold; }
  .signature-area { margin: 6px 0 4px 0; }
  .signature-line { border-bottom: 1px solid #000; margin: 14px 4px 4px 4px; }
  .footer-note { text-align: center; font-weight: bold; font-size: 12px; margin: 4px 0 2px 0; }
  .mt4 { margin-top: 4px; }
  .page-cut { border-top: 2px dashed #888; margin: 6px 0; text-align: center; font-size: 9px; color: #888; padding-top: 2px; }
  .delivery-actions { margin-bottom: 12px; font: 14px sans-serif; display: flex; gap: 8px; flex-wrap: wrap; }
  @media print {
    .delivery-actions { display: none; }
    .page-cut { break-after: auto; }
  }
</style>
</head><body>
${delivery ? `<div class="delivery-actions"><a href="/api/billing/invoices/${encodeURIComponent(delivery.invoiceId)}/pdf" target="_blank" rel="noopener">Descargar PDF ${delivery.fiscal ? "fiscal" : "del voucher"}</a><button onclick="window.print()">Volver a imprimir</button></div>` : ""}
${buildCopy("COPIA CLIENTE", false)}
<div class="page-cut">✂ &nbsp; CORTAR &nbsp; ✂</div>
${buildCopy("COPIA ESTABLECIMIENTO — FIRMAR", true)}

</body></html>`);
  printWindow.document.close();
  // Measure the same 72 mm content width used on paper. A fixed page break
  // between copies used to feed the unused part of the driver's paper size.
  const actions = printWindow.document.querySelector<HTMLElement>(".delivery-actions");
  if (actions) actions.style.display = "none";
  const paperHeight = Math.ceil(printWindow.document.body.getBoundingClientRect().height * 25.4 / 96 + 8);
  const pageStyle = printWindow.document.createElement("style");
  pageStyle.textContent = `@page { size: 80mm ${paperHeight}mm; margin: 4mm; }`;
  printWindow.document.head.appendChild(pageStyle);
  if (actions) actions.style.display = "";
  printWindow.focus();
  printWindow.print();
}
