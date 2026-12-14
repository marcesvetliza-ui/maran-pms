import PDFDocument from "pdfkit";
import { existsSync } from "node:fs";
import { formatDisplayDate, formatDisplayDateTime } from "@shared/date-display";
import type { WebCheckin } from "@shared/schema";
import type { WebCheckinStaySnapshot } from "@shared/webCheckin";
import { assetPath } from "./utils/assetPath";

function embeddedImage(value?: string | null) {
  const match = value?.match(/^data:image\/(?:jpeg|png);base64,([a-zA-Z0-9+/=]+)$/i);
  if (!match || match[1].length > 5 * 1024 * 1024) return null;
  const image = Buffer.from(match[1], "base64");
  if (image.subarray(0, 4).equals(Buffer.from([137, 80, 78, 71]))) {
    if (image.length < 24 || image.readUInt32BE(16) * image.readUInt32BE(20) > 16_000_000) return null;
  }
  return image;
}

export function renderWebCheckinPdf(form: WebCheckin, stay: WebCheckinStaySnapshot): Promise<Buffer> {
  const doc = new PDFDocument({
    size: "A4", margin: 46,
    info: { Title: "Ficha de Preingreso / Web Check-in", Author: "Maran Suites & Towers" },
  });
  const chunks: Buffer[] = [];
  return new Promise((resolve, reject) => {
    doc.on("data", chunk => chunks.push(chunk));
    doc.once("error", reject);
    doc.once("end", () => resolve(Buffer.concat(chunks)));
    try {
      const navy = "#1a3a6c";
      const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
      const heading = (label: string) => {
        if (doc.y > doc.page.height - doc.page.margins.bottom - 58) doc.addPage();
        doc.font("Helvetica-Bold").fontSize(13).fillColor(navy).text(label);
        doc.moveDown(0.35);
      };
      const field = (label: string, value?: string | null) => {
        doc.font("Helvetica-Bold").fontSize(10).fillColor("#263543").text(label + ": ", { continued: true });
        doc.font("Helvetica").text(value || "No registrado", { lineGap: 2 });
        doc.moveDown(0.2);
      };
      const logo = assetPath("hotel-logo.png");
      if (existsSync(logo)) {
        doc.image(logo, doc.page.margins.left, doc.y, { fit: [112, 48] });
        doc.y += 56;
      }
      doc.font("Helvetica-Bold").fontSize(19).fillColor(navy).text("Ficha de Preingreso / Web Check-in");
      doc.moveDown(0.35).font("Helvetica").fontSize(10).fillColor("#263543").text("Maran Suites & Towers · Preingreso sujeto a verificación en Recepción.");
      doc.moveDown();
      if (!form.staySnapshot) {
        doc.text("Registro histórico. La estadía indicada usa los datos actuales de la reserva. No se guardó una copia de los acompañantes declarados en este envío.");
        doc.moveDown();
      }
      heading("Reserva y estadía");
      field("Código de reserva", stay.code);
      field("Llegada", stay.checkInDate ? formatDisplayDate(stay.checkInDate) : null);
      field("Salida", stay.checkOutDate ? formatDisplayDate(stay.checkOutDate) : null);
      field("Tipo de habitación", stay.roomType);
      field("Habitación", stay.roomNumber);
      doc.moveDown();
      heading("Titular");
      field("Nombre", form.confirmedFirstName);
      field("Apellido", form.confirmedLastName);
      field("Tipo de documento", form.confirmedDocumentType);
      field("Número de documento", form.confirmedDocumentNumber);
      field("Nacionalidad", form.confirmedNationality);
      field("Teléfono", form.confirmedPhone);
      field("Correo electrónico", form.confirmedEmail);
      field("Fecha de nacimiento / cumpleaños", stay.guestDetails?.dateOfBirth ? formatDisplayDate(stay.guestDetails.dateOfBirth) : null);
      doc.moveDown();
      heading("Vehículo declarado");
      const vehicle = stay.guestDetails?.vehicle;
      if (vehicle) {
        field("Patente", vehicle.plate);
        field("Marca", vehicle.brand);
        field("Modelo", vehicle.model);
        field("Color", vehicle.color);
      } else {
        doc.font("Helvetica").fontSize(10).fillColor("#263543").text("No registrado en este formulario.");
      }
      doc.moveDown();
      heading("Acompañantes");
      if (!stay.companions.length) {
        doc.font("Helvetica").fontSize(10).fillColor("#263543").text(
          form.staySnapshot ? "No se declararon acompañantes." : "Sin copia histórica verificable.",
        );
      }
      if (!form.staySnapshot && stay.companions.length) {
        doc.font("Helvetica").fontSize(10).fillColor("#263543").text(
          "Acompañantes asociados actualmente a la reserva. No se puede confirmar que correspondan a este envío.",
        );
      }
      stay.companions.forEach((companion, index) => {
        field(String(index + 1), [companion.firstName, companion.lastName, companion.documentType, companion.documentNumber, companion.nationality].filter(Boolean).join(" · "));
      });
      doc.moveDown();
      heading("Llegada y solicitudes");
      field("Llegada estimada", form.estimatedArrivalTime);
      field("Early check-in", form.requestEarlyCheckIn === true ? "Sí · " + (form.earlyCheckInTime || "sin hora indicada") :
        form.staySnapshot || form.requestEarlyCheckIn === false ? "No" : null);
      field("Factura A", form.requestFacturaA === true ? "Sí" : form.staySnapshot ? "No" : null);
      field("Completado (hora argentina)", form.completedAt ? formatDisplayDateTime(form.completedAt) : null);
      field("Aceptación (hora argentina)", form.termsAcceptedAt ? formatDisplayDateTime(form.termsAcceptedAt) : null);

      for (const [label, value] of [["Foto del documento", form.documentPhotoUrl], ["Firma", form.signatureImage]] as const) {
        if (!value) continue;
        doc.addPage();
        heading(label);
        const image = embeddedImage(value);
        try {
          if (!image) throw new Error("Formato no incrustable");
          const top = doc.y + 10;
          const height = doc.page.height - doc.page.margins.bottom - top - 8;
          doc.image(image, doc.page.margins.left, top, { fit: [width, height], align: "center", valign: "center" });
        } catch {
          doc.font("Helvetica").fontSize(10).fillColor("#263543").text("La imagen registrada no está disponible en un formato incrustable.");
        }
      }
      doc.addPage();
      heading("Términos y condiciones aceptados");
      field("Aceptación", form.termsAccepted === true ? "Registrada" : null);
      field("Versión", form.termsVersion != null ? String(form.termsVersion) : null);
      if (form.termsText) {
        doc.font("Helvetica").fontSize(10).fillColor("#263543").text(form.termsText, { width, lineGap: 3 });
      } else {
        doc.font("Helvetica").fontSize(10).fillColor("#263543").text("El texto aceptado no quedó registrado.");
      }
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}
