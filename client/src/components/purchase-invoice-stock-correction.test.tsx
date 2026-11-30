import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryClient } from "@/lib/queryClient";
import { PurchaseInvoiceStockCorrection } from "./purchase-invoice-stock-correction";
vi.mock("@/App", () => ({
  useAuth: () => ({
    user: { role: "resp_administracion" },
    hasPermission: () => true,
  }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
import PurchaseInvoices, { InvoiceDialog } from "@/pages/purchase-invoices";
let snapshot: any, writes: any[];
const onChange = vi.fn();
const items = [
  {
    id: "item",
    name: "Artículo de prueba",
    unit: "unidad",
    isActive: "true",
    costPrice: "10",
  },
];
const warehouses = [
  { id: "warehouse", name: "Depósito general", isActive: "true" },
];
const response = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
  });
beforeEach(() => {
  queryClient.clear();
  onChange.mockClear();
  writes = [];
  window.history.replaceState({}, "", "/purchase-invoices");
  snapshot = {
    id: 1,
    tipo_comprobante: "FACT-C",
    numero_comprobante: "510",
    fecha_emision: "2026-11-30",
    periodo: "11/2026",
    metadata_version: "2026-11-30 10:00:00",
    monto_total: "50",
    monto_neto: "50",
    saldo_pendiente: "50",
    condicion_pago: "cuenta_corriente",
    estado: "pendiente",
    stockImpact: { active: true },
    ordenesPago: [],
    articleLines: [
      {
        id: 11,
        item_id: "item",
        item_name: "Artículo de prueba",
        warehouse_id: "warehouse",
        warehouse_name: "Depósito general",
        quantity: "5",
        input_unit: "unidad",
        stock_quantity: "5",
        stock_unit: "unidad",
        unit_price: "10",
        vat_rate: null,
        line_total: "50",
      },
    ],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method && init.method !== "GET") {
        writes.push({
          url: String(url),
          method: init.method,
          body: JSON.parse(String(init.body || "{}")),
        });
        return response({ ok: true });
      }
      return response(
        String(url) === "/api/purchase-invoices/1"
          ? snapshot
          : String(url) === "/api/purchase-invoices"
            ? [snapshot]
            : String(url) === "/api/inventory/items"
              ? items
              : String(url) === "/api/inventory/warehouses"
                ? warehouses
                : [],
      );
    }),
  );
});
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
});
function show(mode: "edit" | "annul", expectedVersion?: string) {
  return render(
    <QueryClientProvider client={queryClient}>
      <PurchaseInvoiceStockCorrection
        invoiceId={1}
        mode={mode}
        items={items}
        warehouses={warehouses}
        onChange={onChange}
        expectedVersion={expectedVersion}
      />
    </QueryClientProvider>,
  );
}
it("requires an explicit stock decision and reason before allowing annulment", async () => {
  const user = userEvent.setup();
  show("annul");
  await screen.findByLabelText("Qué hacer con el stock");
  expect(onChange.mock.lastCall?.[0].valid).toBe(false);
  expect(screen.getByText(/Artículo de prueba: 5/)).toBeInTheDocument();
  await user.selectOptions(
    screen.getByLabelText("Qué hacer con el stock"),
    "keep",
  );
  await user.type(
    screen.getByLabelText("Motivo de la corrección o anulación"),
    "Compra duplicada",
  );
  await waitFor(() =>
    expect(onChange.mock.lastCall?.[0]).toEqual({
      valid: true,
      body: {
        stockAction: "keep",
        reason: "Compra duplicada",
        expectedPurchaseVersion: snapshot.metadata_version,
      },
    }),
  );
  await user.selectOptions(
    screen.getByLabelText("Qué hacer con el stock"),
    "reverse",
  );
  expect(onChange.mock.lastCall?.[0].body.stockAction).toBe("reverse");
  expect(writes).toHaveLength(0);
});
it("blocks annulment with payments and does not silently choose an inventory action", async () => {
  snapshot.estado = "parcial";
  snapshot.ordenesPago = [{ id: 1, importe_cancelado: "20" }];
  const user = userEvent.setup();
  show("annul");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "pagos o compensaciones",
  );
  await user.selectOptions(
    screen.getByLabelText("Qué hacer con el stock"),
    "reverse",
  );
  await user.type(
    screen.getByLabelText("Motivo de la corrección o anulación"),
    "Anulación solicitada",
  );
  expect(onChange.mock.lastCall?.[0].valid).toBe(false);
  expect(writes).toHaveLength(0);
});
it("sends the saved line identity and edited quantity with the inventory decision", async () => {
  const user = userEvent.setup();
  show("edit");
  const quantity = await screen.findByLabelText("Cantidad 1");
  await user.clear(quantity);
  await user.type(quantity, "8");
  await user.selectOptions(
    screen.getByLabelText("Qué hacer con el stock"),
    "adjust",
  );
  await user.type(
    screen.getByLabelText("Motivo de la corrección o anulación"),
    "Cantidad mal cargada",
  );
  await waitFor(() => expect(onChange.mock.lastCall?.[0].valid).toBe(true));
  expect(onChange.mock.lastCall?.[0].body.stockItems[0]).toMatchObject({
    originalLineId: 11,
    itemId: "item",
    warehouseId: "warehouse",
    quantity: "8",
    unit: "unidad",
    unitCost: "10",
    vatRate: null,
  });
});
it("refuses a stale document instead of mixing its stock with an old edit form", async () => {
  show("edit", "older");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "comprobante cambió",
  );
  expect(screen.queryByLabelText("Cantidad 1")).not.toBeInTheDocument();
  expect(onChange.mock.lastCall?.[0].valid).toBe(false);
});
it("submits the inventory decision in the actual invoice editor", async () => {
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={queryClient}>
      <InvoiceDialog
        open
        embedded
        unifiedLayout
        onClose={vi.fn()}
        suppliers={[]}
        accounts={[]}
        editingInvoice={
          {
            id: 1,
            tipoComprobante: "FACT-C",
            numeroComprobante: "510",
            fechaEmision: "2026-11-30",
            periodo: "11/2026",
            montoNeto: "50",
            montoTotal: "50",
            condicionPago: "cuenta_corriente",
            estado: "pendiente",
            metadataVersion: snapshot.metadata_version,
          } as any
        }
      />
    </QueryClientProvider>,
  );
  await user.click(
    screen.getByRole("button", { name: "Corregir artículos y stock" }),
  );
  expect(screen.getByTestId("btn-submit-invoice")).toBeDisabled();
  await screen.findByLabelText("Cantidad 1");
  await user.selectOptions(
    screen.getByLabelText("Qué hacer con el stock"),
    "keep",
  );
  await user.type(
    screen.getByLabelText("Motivo de la corrección o anulación"),
    "Corrección de detalle",
  );
  await user.click(screen.getByTestId("btn-submit-invoice"));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).toMatchObject({
    url: "/api/purchase-invoices/1",
    method: "PATCH",
    body: {
      stockAction: "keep",
      reason: "Corrección de detalle",
      expectedPurchaseVersion: snapshot.metadata_version,
      montoNeto: "50",
    },
  });
});
it("submits a single explicit reversal from the actual annulment dialog", async () => {
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={queryClient}>
      <PurchaseInvoices />
    </QueryClientProvider>,
  );
  await user.click(await screen.findByTestId("btn-anular-invoice-1"));
  expect(screen.getByTestId("btn-confirm-anular")).toBeDisabled();
  await user.selectOptions(
    await screen.findByLabelText("Qué hacer con el stock"),
    "reverse",
  );
  await user.type(
    screen.getByLabelText("Motivo de la corrección o anulación"),
    "Factura duplicada",
  );
  await user.click(screen.getByTestId("btn-confirm-anular"));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).toEqual({
    url: "/api/purchase-invoices/1",
    method: "DELETE",
    body: {
      stockAction: "reverse",
      reason: "Factura duplicada",
      expectedPurchaseVersion: snapshot.metadata_version,
    },
  });
});

it("can remove the mistaken stock detail while keeping the purchase invoice", async () => {
  const user = userEvent.setup();
  show("edit");
  await screen.findByLabelText("Cantidad 1");
  await user.click(screen.getByRole("button", { name: "Quitar artículo 1" }));
  await user.selectOptions(
    screen.getByLabelText("Qué hacer con el stock"),
    "adjust",
  );
  await user.type(
    screen.getByLabelText("Motivo de la corrección o anulación"),
    "La factura era un servicio",
  );
  await waitFor(() => expect(onChange.mock.lastCall?.[0].valid).toBe(true));
  expect(onChange.mock.lastCall?.[0].body.stockItems).toEqual([]);
  expect(writes).toHaveLength(0);
});
