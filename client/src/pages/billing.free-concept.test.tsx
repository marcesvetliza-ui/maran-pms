import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import { EmitirFacturaDialog } from "./billing";

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
let bodies: any[];
let writes: string[];
beforeEach(() => {
  queryClient.clear();
  bodies = [];
  writes = [];
  vi.spyOn(window, "open").mockImplementation(() => null);
  vi.stubGlobal("fetch", vi.fn(async (input, init) => {
    const path = String(input);
    if (init?.method && init.method !== "GET") {
      writes.push(path);
      bodies.push(JSON.parse(String(init.body)));
    }
    if (path === "/api/billing/invoices" && init?.method === "POST") return Response.json({ id: 910, tipo_comprobante: "FB", punto_venta: 5, numero: 500, cae: "test" });
    return Response.json(path === "/api/spa/treatments" ? [{ id: "spa-test", name: "Masaje de prueba", price: "12100", isActive: "true" }] : []);
  }));
});
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function show(lockItems = false) {
  render(<QueryClientProvider client={queryClient}>
    <EmitirFacturaDialog embedded open onClose={vi.fn()} config={{ arcaAmbiente: "ficticio" }} requireLinkedRecipient cashArea="recepcion" allowedTipos={["FB"]} lockItems={lockItems} />
  </QueryClientProvider>);
}

it("revisa y emite texto libre junto a un concepto del catálogo, sin crear conceptos nuevos", async () => {
  show();
  const user = userEvent.setup();
  await user.click(screen.getByTestId("button-consumidor-final"));
  await user.click(screen.getByTestId("btn-add-free-item"));
  expect(screen.queryByTestId("item-row-1")).not.toBeInTheDocument();
  await user.type(screen.getByTestId("item-description-0"), "Servicio especial para jornada empresarial");
  fireEvent.change(screen.getByTestId("item-quantity-0"), { target: { value: "2" } });
  fireEvent.change(screen.getByTestId("item-price-0"), { target: { value: "12100" } });
  await user.click(screen.getByTestId("btn-add-item-from-catalog"));
  await user.click(await screen.findByTestId("catalog-item-alojamiento"));
  fireEvent.change(screen.getByTestId("item-price-1"), { target: { value: "11050" } });
  await user.click(screen.getByTestId("item-iva-1"));
  await user.click(screen.getByRole("option", { name: "10.5%" }));
  await user.click(screen.getByTestId("btn-emitir-confirmar"));
  expect(screen.getByTestId("btn-confirmar-emitir")).toBeInTheDocument();
  expect(writes).toEqual([]);
  await user.click(screen.getByTestId("btn-confirmar-emitir"));
  await waitFor(() => expect(bodies).toHaveLength(1));
  expect(writes).toEqual(["/api/billing/invoices"]);
  expect(bodies[0].items).toEqual([
    expect.objectContaining({ descripcion: "Servicio especial para jornada empresarial", conceptoLibre: true, cantidad: 2, precioUnitario: 12100, alicuotaIva: "21", subtotal: 24200, subtotalNeto: 20000 }),
    expect.objectContaining({ descripcion: "Alojamiento en Hotel Maran", catalogItem: { source: "accommodation", id: "alojamiento" }, alicuotaIva: "10.5", subtotal: 11050, subtotalNeto: 10000 }),
  ]);
  expect(bodies[0].items[0].catalogItem).toBeUndefined();
  expect(bodies[0].cashFormaPagoDetalle).toEqual([{ method: "efectivo", amount: 35250 }]);
});

it("mantiene las validaciones de descripción y precio antes de revisar", async () => {
  show();
  const user = userEvent.setup();
  await user.click(screen.getByTestId("button-consumidor-final"));
  await user.click(screen.getByTestId("item-mode-0"));
  await user.type(screen.getByTestId("item-description-0"), "   ");
  await user.click(screen.getByTestId("btn-emitir-confirmar"));
  expect(screen.getByTestId("invoice-validation-summary")).toHaveTextContent(/Descripción requerida/);
  expect(screen.getByTestId("invoice-validation-summary")).toHaveTextContent(/Precio debe ser distinto de 0/);
  expect(screen.queryByTestId("btn-confirmar-emitir")).not.toBeInTheDocument();
  expect(writes).toEqual([]);
});

it("convertir un tratamiento en texto libre quita su vínculo SPA y permite volver al catálogo", async () => {
  show();
  const user = userEvent.setup();
  await user.click(screen.getByTestId("button-consumidor-final"));
  await user.click(screen.getByTestId("btn-add-item-from-catalog"));
  await user.click(screen.getByRole("button", { name: "SPA" }));
  await user.click(await screen.findByTestId("catalog-item-spa-test"));
  await user.click(screen.getByTestId("item-mode-0"));
  expect(screen.getByTestId("item-description-0")).toHaveValue("Masaje de prueba");
  await user.click(screen.getByTestId("item-mode-0"));
  await user.click(await screen.findByTestId("item-catalog-option-0-spa-test"));
  expect(screen.getByTestId("item-description-0")).toHaveTextContent("Masaje de prueba");
  await user.click(screen.getByTestId("item-mode-0"));
  await user.clear(screen.getByTestId("item-description-0"));
  await user.type(screen.getByTestId("item-description-0"), "Servicio acordado");
  await user.click(screen.getByTestId("btn-emitir-confirmar"));
  await user.click(screen.getByTestId("btn-confirmar-emitir"));
  await waitFor(() => expect(bodies).toHaveLength(1));
  expect(bodies[0].items[0]).toMatchObject({ descripcion: "Servicio acordado", conceptoLibre: true, precioUnitario: 12100 });
  expect(bodies[0].items[0].spaTreatmentId).toBeUndefined();
  expect(bodies[0].items[0].catalogItem).toBeUndefined();
});

it("no habilita cambios en conceptos bloqueados por el circuito de origen", () => {
  show(true);
  expect(screen.queryByTestId("btn-add-free-item")).not.toBeInTheDocument();
  expect(screen.queryByTestId("item-mode-0")).not.toBeInTheDocument();
  expect(screen.getByTestId("item-description-0")).toHaveAttribute("readonly");
});
