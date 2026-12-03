import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { parseMoneyInput } from "@/lib/money-input";
import { CCPaymentDialog } from "./cc-payment-dialog";

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
const pending = [
  {
    id: "stay",
    date: "2026-09-06",
    type: "cargo",
    description: "Estadía de prueba",
    amount: "144000.00",
    saldoPendiente: 144000,
  },
  {
    id: "invoice520",
    date: "2026-11-26",
    type: "cargo",
    description: "Anticipo FB — Empresa de prueba",
    amount: "588000.00",
    saldoPendiente: 588000,
    reference: "credit-operation:synthetic-reference",
    invoiceDisplay: {
      id: 520,
      type: "FB",
      pointOfSale: 5,
      number: 520,
      status: "emitida",
    },
  },
];
function show() {
  const fetcher = vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) =>
      Response.json(pending),
  );
  vi.stubGlobal("fetch", fetcher);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <CCPaymentDialog
        open
        onOpenChange={vi.fn()}
        entityType="company"
        entityId="fixture"
        entityLabel="Empresa de prueba"
        balance={732000}
        onSuccess={vi.fn()}
      />
    </QueryClientProvider>,
  );
  return fetcher;
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it("identifica el comprobante por su número y explica por qué los ya cubiertos no se ofrecen para pagar", async () => {
  const fetcher = show();
  await screen.findByTestId("row-pending-charge-invoice520");
  expect(
    screen.getByText("Comprobantes con saldo pendiente"),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/Los comprobantes ya pagados no aparecen/),
  ).toBeInTheDocument();
  const row = screen.getByTestId("row-pending-charge-invoice520");
  expect(within(row).getByText("Factura B 00005-00000520")).toBeInTheDocument();
  expect(row).toHaveTextContent("588.000,00");
  expect(row.textContent).not.toContain("credit-operation");
  expect(fetcher).toHaveBeenCalledWith(
    "/api/companies/fixture/account/pending-charges",
  );
});
it("elegir los dos pendientes sugiere 732000 y conserva editable el importe sin registrar pagos al seleccionar", async () => {
  const fetcher = show();
  await screen.findByTestId("checkbox-charge-invoice520");
  const user = userEvent.setup();
  await user.click(screen.getByTestId("checkbox-charge-invoice520"));
  await waitFor(() =>
    expect(
      parseMoneyInput(
        (screen.getByTestId("input-payment-amount-0") as HTMLInputElement)
          .value,
      ),
    ).toBe(588000),
  );
  await user.click(screen.getByTestId("checkbox-charge-stay"));
  await waitFor(() =>
    expect(
      parseMoneyInput(
        (screen.getByTestId("input-payment-amount-0") as HTMLInputElement)
          .value,
      ),
    ).toBe(732000),
  );
  await user.clear(screen.getByTestId("input-charge-amount-invoice520"));
  await user.type(
    screen.getByTestId("input-charge-amount-invoice520"),
    "100000",
  );
  await waitFor(() =>
    expect(
      parseMoneyInput(
        (screen.getByTestId("input-payment-amount-0") as HTMLInputElement)
          .value,
      ),
    ).toBe(244000),
  );
  expect(
    fetcher.mock.calls.every(
      ([, init]) => !init?.method || init.method === "GET",
    ),
  ).toBe(true);
});
