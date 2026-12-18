import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@/App", () => ({ useAuth: () => ({ user: { role: "admin" }, hasPermission: () => true }) }));
import { GuestDetailDialog } from "./guests";

const guest = { id: "history-guest", firstName: "Caso", lastName: "Histórico", nationality: "Argentina" };
const stay = { id: "past-stay", guestId: guest.id, reservationCode: "RES-HISTORY", status: "checked_out", checkInDate: "2001-01-01", checkOutDate: "2001-01-03", nights: 2, totalRoomAmount: "100", room: { roomNumber: "906", roomType: { name: "Doble" } }, charges: [], payments: [] };
const documents = [
  { id: 11, reservationId: stay.id, type: "FB", pointOfSale: 5, number: 11, date: "2001-01-03", recipient: "Caso Histórico", amount: "100", status: "anulada", originalInvoiceId: null },
  { id: 12, reservationId: stay.id, type: "NCB", pointOfSale: 5, number: 9, date: "2001-01-04", recipient: "Caso Histórico", amount: "100", status: "emitida", originalInvoiceId: 11 },
  { id: 13, reservationId: stay.id, type: "FB", pointOfSale: 5, number: 13, date: "2001-01-04", recipient: "Empresa de prueba", amount: "100", status: "emitida", originalInvoiceId: 11 },
];
let client: QueryClient;
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, queryFn: async ({ queryKey }) => (await fetch(queryKey.join("/"))).json() } } });
  client.setQueryData(["/api/reservations"], []);
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input);
    return new Response(JSON.stringify(path.endsWith("/history") ? { reservations: [stay], documents } : path.endsWith("/account") ? {
      balance: 0, movements: [
        { id: "charge", date: "2001-01-03", amount: "100", description: "Factura original", invoiceDisplay: { id: 11, type: "FB", pointOfSale: 5, number: 11, status: "anulada" } },
        { id: "credit", date: "2001-01-04", amount: "-100", description: "Nota de crédito", invoiceDisplay: { id: 12, type: "NCB", pointOfSale: 5, number: 9, status: "emitida" } },
      ],
    } : []), { status: 200 });
  }));
});
afterEach(() => { cleanup(); client.clear(); vi.unstubAllGlobals(); });
function mount() { return render(<QueryClientProvider client={client}><GuestDetailDialog guest={guest as any} open onOpenChange={vi.fn()} /></QueryClientProvider>); }

it("loads a completed historical stay independently of the empty operational reservation list and preserves invoice/NC/company history", async () => {
  mount(); const user = userEvent.setup();
  await waitFor(() => expect(screen.getByTestId("guest-history-stays")).toHaveTextContent("1"));
  await user.click(screen.getByTestId("btn-expand-reservation-past-stay"));
  expect(screen.getByText(/Empresa de prueba/)).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Ver Factura B 0005-00000011" })).toHaveAttribute("href", "/api/billing/invoices/11/pdf");
  expect(screen.getByRole("link", { name: "Ver Nota de crédito B 0005-00000009" })).toHaveAttribute("href", "/api/billing/invoices/12/pdf");
  expect(screen.getByRole("link", { name: "Ver Factura B 0005-00000013" })).toHaveAttribute("href", "/api/billing/invoices/13/pdf");
  expect(screen.getByText("Sobre: Factura B 0005-00000011")).toBeInTheDocument();
  expect(vi.mocked(fetch).mock.calls.some(([path]) => String(path) === "/api/reservations")).toBe(false);
  expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method && init.method !== "GET")).toBe(false);
});

it("shows both account movements even after the NC has reduced the guest's debt to zero", async () => {
  mount(); const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Ver movimientos de cuenta corriente" }));
  const account = screen.getByRole("region", { name: "Historial de cuenta corriente del huésped" });
  expect(await within(account).findByText("Saldo de cuenta corriente del huésped: $0,00")).toBeInTheDocument();
  expect(within(account).getByText("Factura original")).toBeInTheDocument();
  expect(within(account).getByText("Nota de crédito")).toBeInTheDocument();
  expect(within(account).getAllByRole("link", { name: "Ver comprobante vinculado" })).toHaveLength(2);
  expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
});

it("does not invent zero stays on a failed history lookup and can retry", async () => {
  const fallback = vi.mocked(fetch).getMockImplementation()!; let fail = true;
  vi.mocked(fetch).mockImplementation((...args) => fail && String(args[0]).endsWith("/history")
    ? Promise.resolve(new Response(JSON.stringify({ error: "Unavailable" }), { status: 503 })) : fallback(...args));
  mount();
  await screen.findByRole("alert");
  expect(screen.getByTestId("guest-history-stays")).toHaveTextContent("—");
  expect(screen.queryByText("No hay reservaciones registradas")).not.toBeInTheDocument();
  fail = false; await userEvent.click(screen.getByRole("button", { name: "Actualizar historial" }));
  await waitFor(() => expect(screen.getByTestId("guest-history-stays")).toHaveTextContent("1"));
});

it("uses a new guest's own history key instead of showing the previous guest's stays", async () => {
  const view = mount();
  await waitFor(() => expect(screen.getByTestId("guest-history-stays")).toHaveTextContent("1"));
  const fallback = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation((...args) => String(args[0]) === "/api/guests/second-guest/history"
    ? Promise.resolve(new Response(JSON.stringify({ reservations: [], documents: [] }))) : fallback(...args));
  view.rerender(<QueryClientProvider client={client}><GuestDetailDialog guest={{ ...guest, id: "second-guest" } as any} open onOpenChange={vi.fn()} /></QueryClientProvider>);
  await waitFor(() => expect(screen.getByTestId("guest-history-stays")).toHaveTextContent("0"));
  expect(screen.queryByTestId("btn-expand-reservation-past-stay")).not.toBeInTheDocument();
});
