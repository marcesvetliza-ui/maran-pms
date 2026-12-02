import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import { EmitirFacturaDialog } from "./billing";

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
let writes: string[];
const scroll = vi.fn();
const foundation = {
  id: "foundation-fixture",
  razonSocial: "Fundación de prueba",
  condicionIva: "Exento",
  cuilCuit: "30712345670",
};
beforeEach(() => {
  queryClient.clear();
  writes = [];
  scroll.mockClear();
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(scroll);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input, init) => {
      const path = String(input);
      if (init?.method && init.method !== "GET") writes.push(path);
      return Response.json(path === "/api/companies" ? [foundation] : []);
    }),
  );
});
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function show(embedded = true) {
  render(
    <QueryClientProvider client={queryClient}>
      <EmitirFacturaDialog
        embedded={embedded}
        open
        onClose={vi.fn()}
        config={{ arcaAmbiente: "ficticio" }}
        requireLinkedRecipient
        cashArea="recepcion"
        showPaymentMethod
        allowedTipos={["FB"]}
      />
    </QueryClientProvider>,
  );
}
async function accommodation(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByTestId("btn-add-item-from-catalog"));
  await user.click(await screen.findByTestId("catalog-item-alojamiento"));
  fireEvent.change(screen.getByTestId("item-quantity-0"), {
    target: { value: "3" },
  });
  await user.clear(screen.getByTestId("item-price-0"));
  await user.type(screen.getByTestId("item-price-0"), "236000");
  await user.click(screen.getByTestId("center-method-0"));
  await user.click(
    screen.getByRole("option", { name: "Transferencia" }),
  );
  await user.type(screen.getByTestId("center-amount-0"), "708000");
  await user.type(screen.getByTestId("input-retencion-monto"), "0");
}
async function selectFoundation(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByTestId("input-entity-search"), "Fundación");
  await user.click(
    await screen.findByRole("button", { name: /Fundación de prueba/ }),
  );
}

it.each([true, false])(
  "explica y enfoca el receptor pendiente sin enviar el comprobante ni perder importes (embedded=%s)",
  async (embedded) => {
    show(embedded);
    const user = userEvent.setup();
    await user.type(
      screen.getByTestId("input-razon-social"),
      "Fundación sin ficha",
    );
    await accommodation(user);
    await user.click(screen.getByTestId("btn-emitir-confirmar"));
    expect(
      screen.queryByTestId("btn-confirmar-emitir"),
    ).not.toBeInTheDocument();
    expect(writes).toEqual([]);
    expect(screen.getByTestId("invoice-validation-summary")).toHaveTextContent(
      /Receptor.*creala/,
    );
    await waitFor(() =>
      expect(screen.getByTestId("input-entity-search")).toHaveFocus(),
    );
    expect(scroll).toHaveBeenCalled();
    expect(screen.getByTestId("item-quantity-0")).toHaveValue(3);
    expect(screen.getByTestId("item-price-0")).toHaveValue(236000);
    expect(screen.getByTestId("center-amount-0")).toHaveValue(708000);
    await selectFoundation(user);
    await user.click(screen.getByTestId("btn-emitir-confirmar"));
    expect(screen.getByTestId("btn-confirmar-emitir")).toBeInTheDocument();
    expect(
      screen.queryByTestId("invoice-validation-summary"),
    ).not.toBeInTheDocument();
    expect(writes).toEqual([]);
  },
);

it("revisa 3 alojamientos de 236000 por transferencia sin exigir retención", async () => {
  show();
  const user = userEvent.setup();
  await selectFoundation(user);
  await accommodation(user);
  await user.click(screen.getByTestId("btn-emitir-confirmar"));
  expect(screen.getByTestId("btn-confirmar-emitir")).toBeInTheDocument();
  expect(screen.queryByTestId("center-payment-error")).not.toBeInTheDocument();
  expect(writes).toEqual([]);
});

it("lleva al importe del cobro cuando el total no coincide y permite volver desde el resumen", async () => {
  show();
  const user = userEvent.setup();
  await selectFoundation(user);
  await accommodation(user);
  await user.clear(screen.getByTestId("center-amount-0"));
  await user.type(screen.getByTestId("center-amount-0"), "700000");
  await user.click(screen.getByTestId("btn-emitir-confirmar"));
  const summary = screen.getByTestId("invoice-validation-summary");
  expect(summary).toHaveTextContent(/Cobros.*coincidir/);
  await waitFor(() =>
    expect(screen.getByTestId("center-amount-0")).toHaveFocus(),
  );
  await user.click(screen.getByTestId("input-entity-search"));
  await user.click(screen.getByRole("button", { name: /Cobros:.*coincidir/ }));
  expect(screen.getByTestId("center-amount-0")).toHaveFocus();
  expect(writes).toEqual([]);
});
