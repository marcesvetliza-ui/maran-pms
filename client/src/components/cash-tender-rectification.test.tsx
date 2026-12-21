import { afterEach, describe, it, expect, vi } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CashTenderRectification, CashTenderRectificationHistory } from "./cash-tender-rectification";
import { CashCardRectificationHistory } from "./cash-card-rectification";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/lib/queryClient", () => ({ apiRequest: request, parseApiError: (e: Error) => e.message }));
const preview = { previewHash: "a".repeat(64), amount: 49000, receiptTotal: 355656, remainingAmount: 306656, shiftNumber: 452, revision: 1,
  oldMethod: "tarjeta_credito", newMethod: "efectivo", before: { efectivo: 0, tarjeta_credito: 35565600 }, after: { efectivo: 4900000, tarjeta_credito: 30665600 },
  reason: "Cobro recibido en efectivo", evidenceRef: "Confirmado por recepción" };
function mount(onSaved = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><CashTenderRectification invoiceId={2772} method="efectivo" onSaved={onSaved} /></QueryClientProvider>);
  return onSaved;
}
afterEach(() => { cleanup(); sessionStorage.clear(); request.mockReset(); });
describe("administrative partial cash correction", () => {
  it.each([
    {name:'cards', Component:CashCardRectificationHistory, suffix:'card-rectifications'},
    {name:'tenders', Component:CashTenderRectificationHistory, suffix:'tender-rectifications'},
  ])("preserves the default authenticated read of $name history", async ({Component,suffix}) => {
    const client = new QueryClient({defaultOptions:{queries:{retry:false}}});
    request.mockResolvedValue({json:async()=>[]});
    render(<QueryClientProvider client={client}><Component shiftId="fixture-closed-shift" /></QueryClientProvider>);
    await waitFor(()=>expect(request).toHaveBeenCalledWith('GET','/api/cash/shifts/fixture-closed-shift/'+suffix));
    expect(screen.queryByRole('alert')).toBeNull();
    client.clear();
  });
  it("does not request administrative history when the profile or installation has it disabled", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const mounted = render(<QueryClientProvider client={client}><CashTenderRectificationHistory shiftId="fixture-closed-shift" enabled={false} /></QueryClientProvider>);
    expect(request).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
    request.mockResolvedValue({ json: async () => [] });
    mounted.rerender(<QueryClientProvider client={client}><CashTenderRectificationHistory shiftId="fixture-closed-shift" enabled /></QueryClientProvider>);
    await waitFor(() => expect(request).toHaveBeenCalledWith('GET', '/api/cash/shifts/fixture-closed-shift/tender-rectifications'));
    client.clear();
  });
  it("shows the selected portion and unchanged remainder and requires review before confirmation", async () => {
    const user = userEvent.setup(); request.mockImplementation(async (_method, url) => ({ json: async () => url.endsWith("/preview") ? preview : url.endsWith("tender-rectifications") ? [] : {} }));
    const saved = mount(); await user.click(screen.getByText("Rectificar medio en un turno cerrado"));
    expect(screen.queryByText("Confirmar rectificación parcial")).toBeNull();
    expect(screen.getByText("Revisar corrección parcial")).toBeDisabled();
    await user.type(screen.getByLabelText("Motivo de la corrección parcial"), preview.reason);
    await user.type(screen.getByLabelText("Referencia de la corrección parcial"), preview.evidenceRef);
    await user.click(screen.getByText("Revisar corrección parcial"));
    expect(await screen.findByText(/Resto conservado:/)).toHaveTextContent("306.656");
    expect(screen.getByText(/Cobro original:/)).toHaveTextContent("355.656");
    expect(saved).not.toHaveBeenCalled();
    await user.click(screen.getByText("Confirmar rectificación parcial"));
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    const apply = request.mock.calls.find(call => call[1].endsWith("/tender-rectification"));
    expect(apply?.[2]).toMatchObject({ method: "efectivo", reason: preview.reason, evidenceRef: preview.evidenceRef, previewHash: preview.previewHash });
    expect(apply?.[2].operationId).toMatch(/^[a-f0-9-]{36}$/);
    expect(request.mock.calls.some(call => /\/payments|\/cash\/movements/.test(call[1]))).toBe(false);
  });
  it("retries a lost response with the same immutable UUID and data", async () => {
    const user = userEvent.setup(), saved = vi.fn(); let attempts = 0;
    request.mockImplementation(async (_method, url) => {
      if (url.endsWith("/tender-rectification") && ++attempts === 1) throw new Error("Connection lost");
      return { json: async () => url.endsWith("/preview") ? preview : url.endsWith("tender-rectifications") ? [] : {} };
    });
    mount(saved); await user.click(screen.getByText("Rectificar medio en un turno cerrado"));
    await user.type(screen.getByLabelText("Motivo de la corrección parcial"), preview.reason); await user.type(screen.getByLabelText("Referencia de la corrección parcial"), preview.evidenceRef);
    await user.click(screen.getByText("Revisar corrección parcial")); await user.click(await screen.findByText("Confirmar rectificación parcial"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Connection lost");
    expect(screen.getByLabelText("Motivo de la corrección parcial")).toBeDisabled();
    await user.click(screen.getByText("Reintentar la misma rectificación parcial"));
    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    const applies = request.mock.calls.filter(call => call[1].endsWith("/tender-rectification"));
    expect(applies).toHaveLength(2); expect(applies[0][2]).toEqual(applies[1][2]);
    expect(sessionStorage.getItem("cash-tender-rectification:2772")).toBeNull();
  });
});
