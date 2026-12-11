import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ONLINE_PAYMENT_INBOX_PERMISSION } from "@shared/onlinePaymentMovements";
const auth = vi.hoisted(() => ({ role: "reader", allowed: true }));
vi.mock("@/App", () => ({
  useAuth: () => ({
    user: { id: "inbox-test", role: auth.role },
    hasPermission: (key: string) =>
      auth.allowed &&
      (key === ONLINE_PAYMENT_INBOX_PERMISSION ||
        key === "sidebar:/reservations"),
  }),
}));
vi.mock("@/components/planning-reservation-detail", () => ({
  ReservationDetailModal: ({ reservationId, onOpenChange }: any) => (
    <div role="dialog">
      Reserva abierta: {reservationId}
      <button onClick={() => onOpenChange(false)}>Cerrar reserva</button>
    </div>
  ),
}));
import OnlinePaymentsPage from "./online-payments";
let client: QueryClient,
  requests: Array<{ url: string; method: string }>,
  fail = false;
const movement = {
  rowId: "row1",
  linkId: "link1",
  reservationId: "res1",
  reservationCode: "RES-001",
  guestName: "Huésped de prueba",
  reservationStatus: "confirmed",
  date: "2026-12-11T12:00:00Z",
  createdAt: "2026-12-10T12:00:00Z",
  expiresAt: "2026-12-12T12:00:00Z",
  linkStatus: "ready",
  expectedAmount: "1200.00",
  providerPaymentId: "99001",
  providerStatus: "approved",
  providerAmount: "1200.00",
  providerCurrency: "ARS",
  approvedAt: "2026-12-11T12:00:00Z",
  registration: "approved_pending",
  paymentId: null,
  registeredAmount: null,
  message: null,
};
const data = () => ({
  rows: [movement],
  total: 26,
  summary: {
    registeredAmount: "3456.78",
    registeredCount: 2,
    approvedPending: 1,
    review: 0,
    withoutPayment: 3,
  },
});
beforeEach(() => {
  auth.role = "reader";
  auth.allowed = true;
  requests = [];
  fail = false;
  window.history.replaceState(null, "", "/admin/online-payments");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requests.push({ url, method: init?.method || "GET" });
      if (url.includes("/movements"))
        return Response.json(fail ? { error: "Unavailable" } : data(), {
          status: fail ? 503 : 200,
        });
      if (url.endsWith("/settings"))
        return Response.json({
          mode: "production",
          configured: true,
          collectorId: "12345",
          webhookUrl: "https://example.test/hook",
        });
      throw Error("Unexpected request");
    }),
  );
});
afterEach(() => {
  cleanup();
  client?.clear();
  vi.unstubAllGlobals();
});
function mount() {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <OnlinePaymentsPage />
    </QueryClientProvider>,
  );
}
it("shows separate provider and PMS statuses with full-filter totals using GET only", async () => {
  mount();
  const row = await screen.findByTestId("online-payment-movement");
  expect(within(row).getByText("Aprobado")).toBeInTheDocument();
  expect(
    within(row).getByText("Aprobado · Registro pendiente"),
  ).toBeInTheDocument();
  expect(
    within(screen.getByTestId("online-payment-summary")).getByText(
      "ARS 3.456,78",
    ),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("tab", { name: "Configuración" }),
  ).not.toBeInTheDocument();
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /RES-001/ }));
  expect(await screen.findByRole("dialog")).toHaveTextContent("res1");
  await user.click(screen.getByRole("button", { name: "Cerrar reserva" }));
  await user.click(screen.getByRole("button", { name: "Actualizar" }));
  expect(
    requests.every((r) => r.method === "GET" && r.url.includes("/movements")),
  ).toBe(true);
});
it("applies filters explicitly and resets pagination when the search changes", async () => {
  mount();
  await screen.findByTestId("online-payment-movement");
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Siguiente" }));
  await waitFor(() => expect(requests.at(-1)?.url).toContain("page=2"));
  await user.type(
    screen.getByLabelText("Huésped, reserva o pago"),
    "Nombre%_Literal",
  );
  expect(requests.at(-1)?.url).not.toContain("Nombre");
  await user.selectOptions(
    screen.getByLabelText("Estado Mercado Pago"),
    "approved",
  );
  await user.selectOptions(
    screen.getByLabelText("Registro en PMS"),
    "approved_pending",
  );
  expect(screen.getByLabelText("Huésped, reserva o pago")).toHaveValue(
    "Nombre%_Literal",
  );
  expect(
    screen
      .getByRole("button", { name: "Aplicar filtros" })
      .closest("form")
      ?.checkValidity(),
  ).toBe(true);
  fireEvent.submit(
    screen.getByRole("button", { name: "Aplicar filtros" }).closest("form")!,
  );
  await waitFor(() =>
    expect(requests.at(-1)?.url).toContain("search=Nombre%25_Literal"),
  );
  expect(requests.at(-1)?.url).toContain("page=1");
  expect(requests.at(-1)?.url).toContain("provider=approved");
  expect(requests.at(-1)?.url).toContain("registration=approved_pending");
});
it("mounts configuration separately for admin without submitting credentials on entry", async () => {
  auth.role = "admin";
  window.history.replaceState(
    null,
    "",
    "/admin/online-payments?tab=configuration",
  );
  mount();
  expect(
    await screen.findByText("Cuenta conectada · Receptor: 12345."),
  ).toBeInTheDocument();
  expect(requests.map((r) => r.url)).toEqual(["/api/online-payments/settings"]);
  expect(screen.getByLabelText("Access Token de producción")).toHaveValue("");
  await userEvent
    .setup()
    .click(screen.getByRole("tab", { name: "Movimientos" }));
  await screen.findByTestId("online-payment-movement");
  expect(requests.every((r) => r.method === "GET")).toBe(true);
});
it("does not expose settings through a query parameter to a reader", async () => {
  window.history.replaceState(
    null,
    "",
    "/admin/online-payments?tab=configuration",
  );
  mount();
  await screen.findByTestId("online-payment-movement");
  expect(
    screen.queryByLabelText("Access Token de producción"),
  ).not.toBeInTheDocument();
  expect(requests.every((r) => r.url.includes("/movements"))).toBe(true);
});
it("keeps a failed query distinct from zero payments and permits a read-only retry", async () => {
  fail = true;
  mount();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "No se pudieron consultar",
  );
  expect(
    screen.queryByTestId("online-payment-summary"),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByText("No hay movimientos para estos filtros."),
  ).not.toBeInTheDocument();
  fail = false;
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Reintentar" }));
  await screen.findByTestId("online-payment-summary");
});
it("does not present the requested amount as received when provider evidence has no valid amount", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        ...data(),
        rows: [{ ...movement, providerAmount: null, registration: "review" }],
      }),
    ),
  );
  mount();
  const row = await screen.findByTestId("online-payment-movement");
  expect(within(row).getByText("Importe no verificable")).toBeInTheDocument();
  expect(within(row).getByText("Solicitado: ARS 1.200,00")).toBeInTheDocument();
  expect(within(row).queryByText("ARS 1.200,00")).not.toBeInTheDocument();
});
it("does not query payment movements without the read permission", () => {
  auth.allowed = false;
  mount();
  expect(screen.getByText(/No tenés permiso/)).toBeInTheDocument();
  expect(requests).toEqual([]);
});
