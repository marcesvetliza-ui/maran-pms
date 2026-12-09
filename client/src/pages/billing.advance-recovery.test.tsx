import React from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
const api = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/lib/queryClient", async (original) => ({
  ...(await original<typeof import("@/lib/queryClient")>()),
  apiRequest: api,
  queryClient: new QueryClient({
    defaultOptions: { queries: { retry: false } },
  }),
}));
const { EmitirFacturaDialog } = await import("./billing");
const response = (value: any) =>
  new Response(JSON.stringify(value), { status: 200 });
const rejected = {
  reservationId: "stay",
  paymentId: "advance",
  operationId: "operation",
  state: "rejected",
  canVerifyRejection: true,
  rejection: {
    code: "10015",
    environment: "homologacion",
    original: "10015: CUIT no registrado en los padrones de AFIP",
    explanation:
      "ARCA de homologación no reconoce el documento. Conservá el CUIT y la condición IVA reales.",
  },
};
function mount() {
  const onClose = vi.fn(),
    onSuccess = vi.fn();
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <EmitirFacturaDialog
        open
        onClose={onClose}
        onSuccess={onSuccess}
        config={{ arcaAmbiente: "homologacion", puntoVentaHomolog: 5 }}
        skipReview
        showPaymentMethod
        lockItems
        paymentId="advance"
        reservationId="stay"
        initialValues={{
          razonSocial: "Institución exenta",
          cuit: "30716944138",
          condicionIva: "Exento",
          paymentMethod: "transferencia",
          items: [
            { descripcion: "Anticipo registrado", precioUnitario: 346000 },
          ],
        }}
      />
    </QueryClientProvider>,
  );
  return { onClose, onSuccess };
}
describe("Registered advance invoicing dialog", () => {
  beforeEach(() => {
    api.mockReset();
    vi.stubGlobal("open", vi.fn());
  });
  it("automatically verifies a rejection, explains homologation and permits explicit emission with the original collected amount", async () => {
    const user = userEvent.setup();
    let finish!: (value: Response) => void;
    let corrected = false;
    api.mockImplementation(async (method, path) => {
      if (method === "GET")
        return response({
          ...rejected,
          state: corrected ? "ready" : "rejected",
          canVerifyRejection: !corrected,
        });
      if (path.endsWith("/correct-reception"))
        return new Promise((resolve) => {
          finish = (value) => {
            corrected = true;
            resolve(value);
          };
        });
      return response({
        id: 99,
        tipo_comprobante: "FB",
        punto_venta: 5,
        numero: 574,
        monto_total: "346000",
        cae: "12345678901234",
      });
    });
    mount();
    expect(
      await screen.findByText(
        "10015: CUIT no registrado en los padrones de AFIP",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Respuesta de ARCA · Homologación/),
    ).toBeInTheDocument();
    expect(screen.getByTestId("btn-emitir-confirmar")).toBeDisabled();
    expect(
      screen.queryByText("Completar operación pendiente"),
    ).not.toBeInTheDocument();
    await act(async () => finish(response({ corrected: true })));
    await waitFor(() =>
      expect(screen.getByTestId("btn-emitir-confirmar")).toBeEnabled(),
    );
    expect(screen.getByTestId("input-cuit")).toHaveValue("30716944138");
    expect(screen.getByTestId("item-price-0")).toHaveValue(346000);
    await user.click(screen.getByTestId("btn-emitir-confirmar"));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        "POST",
        "/api/billing/invoices",
        expect.objectContaining({
          paymentId: "advance",
          reservaId: "stay",
          tipoComprobante: "FB",
          cliente: expect.objectContaining({
            cuit: "30716944138",
            condicionIva: "Exento",
          }),
          cashFormaPagoDetalle: [{ method: "transferencia", amount: 346000 }],
        }),
      ),
    );
    expect(
      api.mock.calls.some(
        ([method, path]) => method === "POST" && path === "/api/payments",
      ),
    ).toBe(false);
    // This new emission intentionally opens its PDF after a delay. Await that
    // effect here so it cannot hit the next test's replacement window mock.
    await waitFor(() =>
      expect(window.open).toHaveBeenCalledWith("/api/billing/invoices/99/pdf", "_blank"),
    );
  });
  it("a new rejection automatically refreshes verification without resubmitting the invoice", async () => {
    const user = userEvent.setup();
    let rejectedNow = false,
      corrected = false;
    api.mockImplementation(async (method, path) => {
      if (method === "GET")
        return response({
          ...rejected,
          state: rejectedNow && !corrected ? "rejected" : "ready",
          rejection: rejectedNow ? rejected.rejection : null,
        });
      if (path.endsWith("/correct-reception")) {
        corrected = true;
        return response({ corrected: true });
      }
      if (path === "/api/billing/invoices") {
        rejectedNow = true;
        throw new Error('400: {"error":"10015: CUIT no registrado"}');
      }
      throw new Error("Unexpected request");
    });
    mount();
    await waitFor(() =>
      expect(screen.getByTestId("btn-emitir-confirmar")).toBeEnabled(),
    );
    await user.click(screen.getByTestId("btn-emitir-confirmar"));
    expect(
      await screen.findByText(/Se verificó que ARCA no autorizó/),
    ).toBeInTheDocument();
    expect(
      api.mock.calls.filter(
        ([method, path]) =>
          method === "POST" && path === "/api/billing/invoices",
      ),
    ).toHaveLength(1);
    expect(screen.getByTestId("btn-emitir-confirmar")).toBeEnabled();
  });
  it("recovers and links an existing invoice automatically without another emission or opening a PDF", async () => {
    const invoice = {
      id: 99,
      tipo_comprobante: "FB",
      punto_venta: 5,
      numero: 574,
      cae: "12345678901234",
    };
    api.mockImplementation(async (method) =>
      response(
        method === "GET"
          ? { ...rejected, state: "issued", invoice }
          : { linked: true },
      ),
    );
    const { onClose, onSuccess } = mount();
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(onSuccess).toHaveBeenCalledWith(invoice);
    expect(api.mock.calls.map(([method]) => method)).toEqual(["GET", "PATCH"]);
    expect(window.open).not.toHaveBeenCalled();
  });
});
