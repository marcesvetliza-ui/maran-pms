import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
vi.mock("@/lib/queryClient", () => ({ handleSessionExpired: vi.fn() }));
vi.mock("@/lib/session-write-guard", () => ({
  assertSessionWriteAllowed: vi.fn(),
}));
import { GoogleReviews } from "./google-reviews";
const fetcher = vi.fn();
let status: any;
const clients: QueryClient[] = [];
beforeEach(() => {
  window.history.replaceState({}, "", "/reviews");
  status = {
    ready: true,
    connected: true,
    setupMessage: null,
    location: {
      account: "accounts/1",
      name: "locations/2",
      title: "Hotel de prueba",
    },
    connectedAt: "2026-12-11T12:00:00Z",
  };
  fetcher.mockImplementation(async (input: string, init?: RequestInit) => {
    const url = new URL(input, "https://example.invalid");
    let data: any = {};
    if (url.pathname.endsWith("status")) data = status;
    else if (url.pathname.endsWith("opinions"))
      data = {
        reviews: [
          {
            id: url.searchParams.has("pageToken") ? "r2" : "r1",
            author: url.searchParams.has("pageToken")
              ? "Segunda persona"
              : "Primera persona",
            rating: 4,
            comment: "Comentario de Google",
            createdAt: "2026-12-11T12:00:00Z",
            updatedAt: "2026-12-11T12:00:00Z",
            reply: null,
          },
        ],
        totalReviewCount: 51,
        averageRating: 4.2,
        checkedAt: "2026-12-11T12:05:00Z",
        ...(url.searchParams.has("pageToken")
          ? {}
          : { nextPageToken: "page-2" }),
      };
    else if (url.pathname.endsWith("accounts"))
      data = {
        accounts: [{ name: "accounts/1", accountName: "Cuenta del hotel" }],
      };
    else if (url.pathname.endsWith("locations"))
      data = { locations: [{ name: "locations/2", title: "Hotel de prueba" }] };
    else if (url.pathname.endsWith("location"))
      status = {
        ...status,
        location: {
          account: "accounts/1",
          name: "locations/2",
          title: "Hotel de prueba",
        },
      };
    else if (url.pathname.endsWith("disconnect"))
      status = { ...status, connected: false, location: null };
    else throw Error(`Unexpected request ${input} ${init?.method}`);
    return { ok: true, status: 200, json: async () => data };
  });
  vi.stubGlobal("fetch", fetcher);
});
afterEach(() => {
  cleanup();
  clients.forEach((c) => c.clear());
  clients.length = 0;
  vi.unstubAllGlobals();
  fetcher.mockReset();
});
function mount(canConfigure = true) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  return render(
    <QueryClientProvider client={client}>
      <GoogleReviews canConfigure={canConfigure} />
    </QueryClientProvider>,
  );
}
describe("Google reviews within the PMS", () => {
  it("descarta las vistas combinadas al desconectar el perfil", async () => {
    mount();
    await screen.findByText("Primera persona");
    const client = clients[0];
    client.setQueryData(["/api/reviews", "list", "period"], { items: ["old profile"] });
    client.setQueryData(["/api/reviews", "analytics", "period"], { count: 9 });
    await userEvent.click(screen.getByRole("button", { name: "Desconectar" }));
    await userEvent.click(screen.getByRole("button", { name: "Desconectar" }));
    await waitFor(() => expect(client.getQueryData(["/api/reviews", "list", "period"])).toBeUndefined());
    expect(client.getQueryData(["/api/reviews", "analytics", "period"])).toBeUndefined();
  });

  it("explains pending setup without offering a nonfunctional connect button", async () => {
    status = {
      ...status,
      ready: false,
      connected: false,
      location: null,
      setupMessage: "Falta configurar la aplicación de Google.",
    };
    mount();
    await screen.findByText(/Falta configurar la aplicación/);
    expect(
      screen.queryByRole("button", { name: "Conectar con Google" }),
    ).not.toBeInTheDocument();
    expect(fetcher.mock.calls.map((c) => c[0])).toEqual([
      "/api/reviews/google/status",
    ]);
  });
  it("shows original Google content, stars, hotel-local publication time and all pages", async () => {
    mount(false);
    await screen.findByText("Primera persona");
    expect(screen.getByLabelText("4 de 5 estrellas")).toBeInTheDocument();
    expect(
      screen.getByText(/Publicada 11\/12\/2026 09:00/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Desconectar" }),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Siguiente/ }));
    await screen.findByText("Segunda persona");
    expect(screen.queryByText("Primera persona")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Siguiente/ })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Anterior" }));
    await screen.findByText("Primera persona");
  });
  it("keeps the text search explicitly limited to the displayed page", async () => {
    mount(false);
    await screen.findByText("Primera persona");
    await userEvent.type(
      screen.getByLabelText("Buscar nombre o texto en esta página"),
      "missing",
    );
    expect(
      screen.getByText("No hay coincidencias en esta página."),
    ).toBeInTheDocument();
  });
  it("requires explicit account and hotel selection, using a protected mutation", async () => {
    status = { ...status, location: null };
    mount();
    const account = await screen.findByLabelText(
      "Cuenta de Google Business Profile",
    );
    await screen.findByRole("option", { name: "Cuenta del hotel" });
    await userEvent.selectOptions(account, "accounts/1");
    const profile = await screen.findByLabelText("Perfil del hotel");
    await screen.findByRole("option", { name: "Hotel de prueba" });
    await userEvent.selectOptions(profile, "locations/2");
    await userEvent.click(
      screen.getByRole("button", { name: "Usar este perfil" }),
    );
    await screen.findByText("Primera persona");
    const call = fetcher.mock.calls.find(
      (c) => c[0] === "/api/reviews/google/location",
    )!;
    expect(call[1].headers["X-Maran-Google"]).toBe("1");
    expect(JSON.parse(call[1].body)).toEqual({
      account: "accounts/1",
      location: "locations/2",
    });
  });
  it("requires confirmation before disconnect and removes visible remote content", async () => {
    mount();
    await screen.findByText("Primera persona");
    await userEvent.click(
      screen.getByRole("button", { name: "Desconectar" }),
    );
    const confirm = await screen.findByRole("alertdialog");
    expect(confirm).toBeInTheDocument();
    expect(fetcher.mock.calls.some((c) => c[0].endsWith("disconnect"))).toBe(
      false,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Desconectar" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("Primera persona")).not.toBeInTheDocument(),
    );
    await screen.findByText("Google todavía no está conectado.");
  });
});
