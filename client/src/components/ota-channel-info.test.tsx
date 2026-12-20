import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { OtaChannelInfoSummary } from "./ota-channel-info";
afterEach(cleanup);
it("shows distinct references and declared collection without marking a reservation as paid", () => {
  render(
    <OtaChannelInfoSummary
      information={{
        reference: "OTA-EXAMPLE-123",
        pnr: "AB12CD",
        paymentCollect: "ota",
        paymentType: "credit_card",
      }}
      channel="Despegar"
    />,
  );
  expect(screen.getByText("AB12CD")).toBeInTheDocument();
  expect(screen.getByText("OTA-EXAMPLE-123")).toBeInTheDocument();
  expect(screen.getByText("Despegar")).toBeInTheDocument();
  expect(screen.queryByText("Instrumento de pago informado")).not.toBeInTheDocument();
  expect(screen.queryByText("Tarjeta de crédito")).not.toBeInTheDocument();
  expect(
    screen.getByText(/saldo se consultan en el folio/),
  ).toBeInTheDocument();
  expect(
    screen.queryByText(/pagada|cobrado|saldo cero/i),
  ).not.toBeInTheDocument();
});
it("explicitly distinguishes unavailable data from declared property collection", () => {
  const { rerender } = render(
    <OtaChannelInfoSummary
      information={{
        reference: null,
        pnr: null,
        paymentCollect: null,
        paymentType: null,
      }}
    />,
  );
  expect(
    screen.getByText("No disponible en los datos consultados"),
  ).toBeInTheDocument();
  rerender(
    <OtaChannelInfoSummary
      information={{
        reference: null,
        pnr: null,
        paymentCollect: "property",
        paymentType: "cash",
      }}
    />,
  );
  expect(screen.getByText("El alojamiento")).toBeInTheDocument();
  expect(screen.queryByText("Efectivo")).not.toBeInTheDocument();
});
it("separa Prepago de Cuenta corriente y muestra neto e impuestos en moneda de origen", () => {
  render(
    <OtaChannelInfoSummary
      information={{
        reference: "OTA-SYNTHETIC",
        pnr: "PNR-SYNTHETIC",
        paymentCollect: "ota",
        paymentType: "credit_card",
        bookingPayment: "prepaid",
        hotelPayment: "current_account",
        pricing: {
          currency: "USD",
          totalCents: 8240,
          netCents: 6810,
          taxCents: 1430,
          status: "reported",
          rooms: [],
        },
      }}
      channel="Despegar"
    />,
  );
  expect(screen.getByText("Prepago")).toBeInTheDocument();
  expect(screen.getByText("Cuenta corriente")).toBeInTheDocument();
  expect(screen.queryByText("Tarjeta de crédito")).not.toBeInTheDocument();
  expect(screen.getByText("USD 68,10")).toBeInTheDocument();
  expect(screen.getByText("USD 14,30")).toBeInTheDocument();
  expect(screen.getByText("USD 82,40")).toBeInTheDocument();
});
