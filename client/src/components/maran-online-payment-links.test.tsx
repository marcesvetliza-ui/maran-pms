import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
const auth = vi.hoisted(() => ({ allowed: true }));
vi.mock("@/App", () => ({
  useAuth: () => ({
    user: { id: "mp-user" },
    hasPermission: () => auth.allowed,
  }),
}));
import { OnlinePaymentLinks } from "./online-payment-links";
import { OnlinePaymentsSettings } from "./configuration/online-payments-settings";
let client: QueryClient;
beforeEach(() => {
  auth.allowed = true;
});
afterEach(() => {
  cleanup();
  client?.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});
function mount(node: any) {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}
const link = (body: any) => ({
  ...body,
  status: "ready",
  checkoutUrl:
    "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=synthetic",
  createdAt: new Date().toISOString(),
  message: null,
  receipts: [],
});
const button = () => screen.findByRole("button", { name: "Enlace de pago" });
it("consults a supplied payment ID on its existing link without generating a new checkout", async () => {
  const existing: any = {
    ...link({
      id: "old-link",
      reservationId: "res-1",
      amount: "2.00",
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
    }),
    receipts: [],
  };
  const writes: any[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: any) => {
      if (url.endsWith("/status"))
        return Response.json({ configured: true, mode: "production" });
      if (init?.method === "POST") {
        writes.push({ url, body: JSON.parse(init.body) });
        existing.status = "posted";
        existing.receipts = [
          {
            id: "123456789",
            status: "approved",
            posting: "posted",
            paymentId: "local-existing",
            message: null,
          },
        ];
        return Response.json(existing);
      }
      return Response.json([existing]);
    }),
  );
  const onRecorded = vi.fn();
  mount(
    <OnlinePaymentLinks
      reservationId="res-1"
      suggestedAmount={219000}
      onRecorded={onRecorded}
    />,
  );
  const user = userEvent.setup();
  await user.click(await button());
  await user.click(await screen.findByText("Ya pagó y todavía no aparece"));
  const action = screen.getByRole("button", {
    name: "Consultar por ID del pago",
  });
  expect(action).toBeDisabled();
  await user.type(
    screen.getByLabelText("ID del pago de Mercado Pago"),
    "123456789",
  );
  await user.click(action);
  await waitFor(() => expect(onRecorded).toHaveBeenCalledTimes(1));
  expect(writes).toEqual([
    {
      url: "/api/online-payments/links/old-link/payment",
      body: { paymentId: "123456789" },
    },
  ]);
});
it("does not query or show the action without permission", () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  auth.allowed = false;
  mount(
    <OnlinePaymentLinks
      reservationId="res-1"
      suggestedAmount={100}
      onRecorded={vi.fn()}
    />,
  );
  expect(screen.queryByText("Enlace de pago")).not.toBeInTheDocument();
  expect(fetch).not.toHaveBeenCalled();
});
it("keeps the action hidden before an account is configured", async () => {
  const fetch = vi.fn(async (_url: string) =>
    Response.json({ configured: false, mode: "production" }),
  );
  vi.stubGlobal("fetch", fetch);
  mount(
    <OnlinePaymentLinks
      reservationId="res-1"
      suggestedAmount={100}
      onRecorded={vi.fn()}
    />,
  );
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(
    screen.queryByRole("button", { name: "Enlace de pago" }),
  ).not.toBeInTheDocument();
  expect(String(fetch.mock.calls[0][0])).toBe("/api/online-payments/status");
});
it("creates one real-mode preference request and shares its existing URL without posting money", async () => {
  const writes: any[] = [],
    links: any[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: any) => {
      if (url.endsWith("/status"))
        return Response.json({ configured: true, mode: "production" });
      if (init?.method === "POST") {
        const body = JSON.parse(init.body);
        writes.push({ url, body });
        links.push(link(body));
        return Response.json(links[0]);
      }
      return Response.json(links);
    }),
  );
  mount(
    <OnlinePaymentLinks
      reservationId="res-1"
      suggestedAmount={100}
      onRecorded={vi.fn()}
    />,
  );
  const user = userEvent.setup();
  await user.click(await button());
  await user.click(
    await screen.findByRole("button", { name: "Generar enlace de pago" }),
  );
  await user.click(
    await screen.findByRole("button", { name: "Copiar mensaje" }),
  );
  const message = await navigator.clipboard.readText();
  expect(message).toContain("Maran Suites & Towers");
  expect(message).not.toContain("PRUEBA");
  expect(message).toContain(links[0].checkoutUrl);
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({
    url: "/api/online-payments/links",
    body: { reservationId: "res-1", amount: "100.00" },
  });
});
it("preserves an uncertain request and resends its same identity", async () => {
  let first = true;
  const bodies: any[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: any) => {
      if (url.endsWith("/status")) return Response.json({ configured: true });
      if (init?.method === "POST") {
        const b = JSON.parse(init.body);
        bodies.push(b);
        if (first) {
          first = false;
          throw Error("Lost response");
        }
        return Response.json(link(b));
      }
      return Response.json([]);
    }),
  );
  mount(
    <OnlinePaymentLinks
      reservationId="res-1"
      suggestedAmount={100}
      onRecorded={vi.fn()}
    />,
  );
  const user = userEvent.setup();
  await user.click(await button());
  await user.click(
    await screen.findByRole("button", { name: "Generar enlace de pago" }),
  );
  await screen.findByRole("alert");
  expect(screen.getByLabelText("Importe de la seña (ARS)")).toBeDisabled();
  await user.click(
    screen.getByRole("button", { name: "Consultar mismo intento" }),
  );
  await waitFor(() => expect(bodies).toHaveLength(2));
  expect(bodies[1]).toEqual(bodies[0]);
});
it("releases a lost attempt once a payment is posted without a reusable checkout", async () => {
  const pending = {
    id: "12345678-1234-4234-8234-123456789012",
    reservationId: "res-1",
    amount: "100.00",
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
  };
  sessionStorage.setItem("mp-link:mp-user:res-1", JSON.stringify(pending));
  const recorded = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      Response.json(
        url.endsWith("/status")
          ? { configured: true }
          : [
              {
                ...link(pending),
                checkoutUrl: null,
                status: "posted",
                receipts: [
                  {
                    id: "123",
                    status: "approved",
                    posting: "posted",
                    paymentId: "local",
                    message: null,
                  },
                ],
              },
            ],
      ),
    ),
  );
  mount(
    <OnlinePaymentLinks
      reservationId="res-1"
      suggestedAmount={100}
      onRecorded={recorded}
    />,
  );
  await userEvent.click(await button());
  await screen.findByText("Anticipo registrado");
  await waitFor(() => expect(sessionStorage.length).toBe(0));
  expect(screen.getByLabelText("Importe de la seña (ARS)")).toBeEnabled();
  expect(
    screen.queryByRole("button", { name: "Copiar mensaje" }),
  ).not.toBeInTheDocument();
  expect(recorded).toHaveBeenCalledTimes(1);
});
it("shows the unconfigured production wallet and saves credentials only in the private request", async () => {
  const bodies: any[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: any) => {
      if (init?.method === "PUT") bodies.push(JSON.parse(init.body));
      return Response.json({
        mode: "production",
        configured: bodies.length > 0,
        collectorId: bodies.length ? "123" : null,
        webhookUrl:
          "https://maranpms.com.ar/api/public/online-payments/mercadopago",
      });
    }),
  );
  mount(<OnlinePaymentsSettings />);
  const user = userEvent.setup();
  await screen.findByText(/pendiente de configuración/);
  await user.type(
    screen.getByLabelText("Access Token de producción"),
    "APP_USR-synthetic-private-token",
  );
  await user.type(
    screen.getByLabelText("Clave de firma de Webhooks"),
    "synthetic-private-signature",
  );
  await user.click(
    screen.getByRole("button", { name: "Verificar y conectar cuenta" }),
  );
  await screen.findByText(/Cuenta verificada y conectada/);
  expect(bodies).toHaveLength(1);
  expect(screen.getByLabelText("Access Token de producción")).toHaveValue("");
  expect(screen.getByLabelText("Clave de firma de Webhooks")).toHaveValue("");
  expect(sessionStorage.length).toBe(0);
});
it("inspects the configured real wallet without resending secrets or creating links", async () => {
  const calls: any[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: any) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body });
      return Response.json(
        url.endsWith("/inspect")
          ? {
              collectorId: "123",
              siteId: "MLA",
              testUser: false,
              credentialKind: "live",
              checkedAt: new Date().toISOString(),
            }
          : {
              mode: "production",
              configured: true,
              collectorId: "123",
              webhookUrl:
                "https://maranpms.com.ar/api/public/online-payments/mercadopago",
            },
      );
    }),
  );
  mount(<OnlinePaymentsSettings />);
  await userEvent.click(
    await screen.findByRole("button", { name: "Revisar cuenta conectada" }),
  );
  await screen.findByText(/Cuenta real de Argentina/);
  expect(calls.filter((c) => c.method !== "GET")).toEqual([
    {
      url: "/api/online-payments/settings/inspect",
      method: "POST",
      body: undefined,
    },
  ]);
});
