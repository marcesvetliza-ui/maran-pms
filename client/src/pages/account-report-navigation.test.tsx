import { QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryClient } from "@/lib/queryClient";
import { getArgentinaToday } from "@/lib/utils";
const state = vi.hoisted(() => ({ allowed: true, navigate: vi.fn() }));
vi.mock("wouter", async (original) => ({
  ...(await original<any>()),
  useLocation: () => ["/admin/cuentas", state.navigate],
}));
vi.mock("@/App", () => ({
  useAuth: () => ({
    user: { role: "jefe_recepcion" },
    hasPermission: () => state.allowed,
  }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/cc-invoice-tracking-section", () => ({
  CcInvoiceTrackingSection: () => null,
}));
import AdminCuentasPage from "./admin-cuentas";
import BillingPage from "./billing";
let requests: { url: string; method: string }[];
beforeEach(() => {
  queryClient.clear();
  requests = [];
  state.allowed = true;
  state.navigate.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input, init) => {
      const url = String(input);
      requests.push({ url, method: init?.method || "GET" });
      if (url.startsWith("/api/account-summary"))
        return Response.json({ companies: [], agencies: [], guests: [] });
      if (url.startsWith("/api/billing/invoices?"))
        return Response.json([
          {
            id: 40,
            tipo_comprobante: "cierre_habitacion",
            punto_venta: 5,
            numero: 40,
            fecha_emision: "2026-11-28",
            cliente_razon_social: "Huésped de prueba",
            monto_total: "142000.00",
            estado: "emitida",
          },
        ]);
      if (url === "/api/billing/config")
        return Response.json({ arcaAmbiente: "homologacion" });
      return Response.json([]);
    }),
  );
});
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});
function show(Page: typeof AdminCuentasPage | typeof BillingPage) {
  render(
    <QueryClientProvider client={queryClient}>
      <Page />
    </QueryClientProvider>,
  );
}
it("identifica el alcance de CC y abre los comprobantes del mismo período sin emitir ni cobrar", async () => {
  show(AdminCuentasPage);
  const user = userEvent.setup();
  expect(
    screen.getByRole("heading", {
      name: "Facturación y cobros de cuentas corrientes",
    }),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/incluidos los vouchers internos/),
  ).toBeInTheDocument();
  fireEvent.change(screen.getByTestId("input-reporte-from"), {
    target: { value: "2026-11-28" },
  });
  fireEvent.change(screen.getByTestId("input-reporte-to"), {
    target: { value: "2026-11-28" },
  });
  await user.click(screen.getByTestId("button-report-issued-documents"));
  expect(state.navigate).toHaveBeenCalledWith(
    "/billing?desde=2026-11-28&hasta=2026-11-28",
  );
  expect(requests.every((r) => r.method === "GET")).toBe(true);
});
it("no ofrece navegación a Facturación cuando el rol no tiene ese permiso", () => {
  state.allowed = false;
  show(AdminCuentasPage);
  expect(
    screen.queryByTestId("button-report-issued-documents"),
  ).not.toBeInTheDocument();
});
it("conserva el 28/11 al abrir Facturación y permite identificar y filtrar el voucher interno", async () => {
  window.history.replaceState(
    {},
    "",
    "/billing?desde=2026-11-28&hasta=2026-11-28",
  );
  show(BillingPage);
  await screen.findByTestId("invoice-actions-40");
  await waitFor(() =>
    expect(
      requests.some((r) =>
        r.url.includes(
          "/api/billing/invoices?desde=2026-11-28&hasta=2026-11-28",
        ),
      ),
    ).toBe(true),
  );
  expect(screen.getByText("Voucher Habitaciones")).toBeInTheDocument();
  const user = userEvent.setup();
  await user.click(screen.getByTestId("select-filtro-tipo"));
  await user.click(
    screen.getByRole("option", { name: "Voucher Habitaciones" }),
  );
  await waitFor(() =>
    expect(requests.some((r) => r.url.includes("tipo=cierre_habitacion"))).toBe(
      true,
    ),
  );
  expect(requests.every((r) => r.method === "GET")).toBe(true);
});
it("ignora un período inválido del enlace y conserva el período habitual", async () => {
  window.history.replaceState(
    {},
    "",
    "/billing?desde=2026-02-30&hasta=2026-11-28",
  );
  show(BillingPage);
  const today = getArgentinaToday();
  await waitFor(() =>
    expect(
      requests.some((r) =>
        r.url.includes(
          `/api/billing/invoices?desde=${today.slice(0, 7)}-01&hasta=${today}`,
        ),
      ),
    ).toBe(true),
  );
});
