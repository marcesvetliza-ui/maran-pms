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
  expect(screen.getByText("Tarjeta de crédito")).toBeInTheDocument();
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
  expect(screen.getByText("Efectivo")).toBeInTheDocument();
});
