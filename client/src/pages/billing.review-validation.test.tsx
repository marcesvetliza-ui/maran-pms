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
let bodies: any[];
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
  bodies = [];
  scroll.mockClear();
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(scroll);
  vi.spyOn(window, "open").mockImplementation(() => null);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input, init) => {
      const path = String(input);
      if (init?.method && init.method !== "GET") {
        writes.push(path);
        bodies.push(JSON.parse(String(init.body)));
      }
      if (path === "/api/billing/invoices" && init?.method === "POST")
        return Response.json({
          id: 910,
          tipo_comprobante: "FB",
          punto_venta: 5,
          numero: 500,
          cae: "test",
        });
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
  await user.click(screen.getByRole("option", { name: "Transferencia" }));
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
      /Receptor.*Cliente ocasional/,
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

async function occasionalFoundation(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByTestId("button-cliente-ocasional"));
  await user.type(
    screen.getByTestId("input-razon-social"),
    "Fundación sin ficha",
  );
  await user.click(screen.getByTestId("select-condicion-iva"));
  await user.click(screen.getByRole("option", { name: "Exento" }));
  await user.type(screen.getByTestId("input-cuit"), "30716219867");
  await accommodation(user);
}
it.each([false, true])(
  "emite al cliente ocasional y guarda una ficha sólo por decisión explícita (guardar=%s)",
  async (save) => {
    show();
    const user = userEvent.setup();
    await occasionalFoundation(user);
    expect(screen.getByTestId("checkbox-save-occasional")).not.toBeChecked();
    if (save) {
      await user.click(screen.getByTestId("checkbox-save-occasional"));
      expect(screen.getByTestId("checkbox-save-occasional")).toBeChecked();
    }
    await user.click(screen.getByTestId("center-method-0"));
    expect(
      screen.getByRole("option", { name: "Cuenta Corriente" }),
    ).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("{Escape}");
    await user.click(screen.getByTestId("btn-emitir-confirmar"));
    expect(
      screen.getByTestId("occasional-recipient-confirmation"),
    ).toHaveTextContent(save ? /Guardar en Empresas/ : /Sin guardar una ficha/);
    expect(writes).toEqual([]);
    await user.click(screen.getByTestId("btn-confirmar-emitir"));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({
      recipientMode: "centro_comprobantes",
      recipientOccasional: true,
      cliente: {
        razonSocial: "Fundación sin ficha",
        cuit: "30-71621986-7",
        condicionIva: "Exento",
      },
      cashFormaPagoDetalle: [{ method: "transferencia", amount: 708000 }],
    });
    expect(bodies[0].recipientEntity).toBeUndefined();
    expect(bodies[0].saveOccasionalRecipient).toEqual(
      save ? { type: "company" } : undefined,
    );
  },
);
it("exige CUIT a una fundación exenta ocasional antes de revisar", async () => {
  show();
  const user = userEvent.setup();
  await occasionalFoundation(user);
  await user.clear(screen.getByTestId("input-cuit"));
  await user.click(screen.getByTestId("btn-emitir-confirmar"));
  expect(screen.queryByTestId("btn-confirmar-emitir")).not.toBeInTheDocument();
  expect(screen.getByTestId("invoice-validation-summary")).toHaveTextContent(
    /CUIT/,
  );
  await waitFor(() => expect(screen.getByTestId("input-cuit")).toHaveFocus());
  expect(writes).toEqual([]);
});
it("al elegir una ficha sale del modo ocasional y no manda una solicitud de alta", async () => {
  show();
  const user = userEvent.setup();
  await occasionalFoundation(user);
  await user.click(screen.getByTestId("checkbox-save-occasional"));
  await selectFoundation(user);
  expect(
    screen.queryByTestId("checkbox-save-occasional"),
  ).not.toBeInTheDocument();
  await user.click(screen.getByTestId("btn-emitir-confirmar"));
  await user.click(screen.getByTestId("btn-confirmar-emitir"));
  await waitFor(() => expect(bodies).toHaveLength(1));
  expect(bodies[0].recipientEntity).toEqual({
    type: "company",
    id: foundation.id,
  });
  expect(bodies[0].recipientOccasional).toBeUndefined();
  expect(bodies[0].saveOccasionalRecipient).toBeUndefined();
});
