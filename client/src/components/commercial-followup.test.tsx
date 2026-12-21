import {
  fireEvent,
  render,
  screen,
  waitFor,
  cleanup,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XENIA_FOLLOWUP as P } from "@shared/commercialFollowup";
import { CommercialFollowup } from "./commercial-followup";
const state = vi.hoisted(() => ({
  permissions: [] as string[],
  userId: "user-a",
  calls: [] as any[],
  duplicates: 0,
  fail: false,
}));
vi.mock("@/App", () => ({
  useAuth: () => ({
    user: { id: state.userId },
    hasPermission: (key: string) => state.permissions.includes(key),
  }),
}));
vi.mock("wouter", () => ({ useSearch: () => "" }));
vi.mock("@/lib/queryClient", () => ({
  apiRequest: vi.fn(async (method: string, url: string, body?: any) => {
    state.calls.push({ method, url, body });
    if (method === "POST" && url.endsWith("/preview"))
      return {
        json: async () => ({
          duplicateCount: state.duplicates,
          noContact: false,
        }),
      };
    if (method === "POST") {
      if (state.fail) throw new Error("No se pudo confirmar el envío");
      return { json: async () => ({ id: "saved-id" }) };
    }
    if (url.includes("/owners"))
      return {
        json: async () => [{ id: "user-a", label: "Comercial de prueba" }],
      };
    if (url.includes("/operations/"))
      return {
        json: async () => ({ status: "completed", result: { id: "saved-id" } }),
      };
    return {
      json: async () => ({
        items: [],
        total: 0,
        counts: { today: 0, overdue: 0, contacts: 0, won: 0 },
        today: "2026-12-05",
      }),
    };
  }),
}));
function mount() {
  const c = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={c}>
      <CommercialFollowup />
    </QueryClientProvider>,
  );
}
async function fill() {
  const u = userEvent.setup();
  await u.click(screen.getByRole("button", { name: "Nueva consulta" }));
  await u.type(screen.getByLabelText("Nombre"), "Persona sin legajo");
  await u.type(screen.getByLabelText("Teléfono"), "1155551234");
  await u.type(
    screen.getByLabelText("Interés o propuesta"),
    "Paquete de fin de semana",
  );
  return u;
}
beforeEach(() => {
  state.permissions = Object.values(P);
  state.userId = "user-a";
  state.calls = [];
  state.duplicates = 0;
  state.fail = false;
  sessionStorage.clear();
});
afterEach(cleanup);
describe("commercial agenda continuity and access", () => {
  it("records a free consultation without guest creation or financial requests", async () => {
    mount();
    const u = await fill();
    fireEvent.submit(
      screen.getByRole("button", { name: "Guardar consulta" }).closest("form")!,
    );
    await screen.findByText(
      "Guardado. La agenda y el historial quedaron actualizados.",
    );
    const writes = state.calls.filter(
      (c) => c.method === "POST" && !c.url.endsWith("/preview"),
    );
    expect(writes).toHaveLength(1);
    expect(writes[0].body).toMatchObject({
      name: "Persona sin legajo",
      phone: "1155551234",
      source: null,
    });
    expect(
      state.calls.every((c) => c.url.startsWith("/api/xenia/commercial-followup")),
    ).toBe(true);
  });
  it("warns about a duplicate and allows explicitly saving another opportunity", async () => {
    state.duplicates = 1;
    mount();
    const u = await fill();
    fireEvent.submit(
      screen.getByRole("button", { name: "Guardar consulta" }).closest("form")!,
    );
    await screen.findByText(/Ya hay 1 seguimiento/);
    expect(
      state.calls.filter(
        (c) => c.method === "POST" && !c.url.endsWith("/preview"),
      ),
    ).toHaveLength(0);
    fireEvent.submit(
      screen
        .getByRole("button", { name: "Guardar de todos modos" })
        .closest("form")!,
    );
    await screen.findByText(
      "Guardado. La agenda y el historial quedaron actualizados.",
    );
    expect(
      state.calls.filter(
        (c) => c.method === "POST" && !c.url.endsWith("/preview"),
      ),
    ).toHaveLength(1);
  });
  it("create-only users do not request the global agenda or history", async () => {
    state.permissions = [P.create];
    mount();
    await screen.findByText("Podés registrar una consulta para Comercial");
    expect(screen.queryByRole("tab")).toBeNull();
    expect(state.calls.some((c) => c.url.includes("/?view="))).toBe(false);
    await fill();
  });
  it("retains a lost response across reload and consulting never replays a POST", async () => {
    mount();
    const u = await fill();
    state.fail = true;
    fireEvent.submit(
      screen.getByRole("button", { name: "Guardar consulta" }).closest("form")!,
    );
    await screen.findByRole("alert");
    expect(screen.getByLabelText("Nombre")).toHaveValue("Persona sin legajo");
    const writes = state.calls.filter(
      (c) => c.method === "POST" && !c.url.endsWith("/preview"),
    );
    const nonce = writes[0].body.requestId;
    cleanup();
    state.calls = [];
    mount();
    await screen.findByText("Envíos sin confirmar");
    expect(state.calls.some((c) => c.method === "POST")).toBe(false);
    await u.click(screen.getByRole("button", { name: "Consultar resultado" }));
    await screen.findByText(
      "El envío ya estaba guardado. Recuperamos el resultado sin repetirlo.",
    );
    expect(
      state.calls.find((c) => c.url.includes("/operations/")).url,
    ).toContain(nonce);
    expect(state.calls.some((c) => c.method === "POST")).toBe(false);
  });
  it("keeps one immutable intent when fields are changed after a lost response", async () => {
    mount();
    const u = await fill();
    state.fail = true;
    fireEvent.submit(
      screen.getByRole("button", { name: "Guardar consulta" }).closest("form")!,
    );
    await screen.findByRole("alert");
    await u.clear(screen.getByLabelText("Interés o propuesta"));
    await u.type(
      screen.getByLabelText("Interés o propuesta"),
      "Otro interés escrito después del corte",
    );
    fireEvent.submit(
      screen.getByRole("button", { name: "Guardar consulta" }).closest("form")!,
    );
    await screen.findByText(/El envío original sigue sin confirmar/);
    expect(
      state.calls.filter(
        (c) => c.method === "POST" && !c.url.endsWith("/preview"),
      ),
    ).toHaveLength(1);
    const saved = JSON.parse(
      sessionStorage.getItem("commercial-pending:v1:user-a")!,
    );
    expect(saved).toHaveLength(1);
    expect(saved[0].body.interest).toBe("Paquete de fin de semana");
    expect(screen.getByLabelText("Interés o propuesta")).toHaveValue(
      "Otro interés escrito después del corte",
    );
  });
  it("does not expose another user’s uncertain submissions on the shared computer", async () => {
    sessionStorage.setItem(
      "commercial-pending:v1:user-a",
      JSON.stringify([
        {
          path: "/",
          body: { requestId: crypto.randomUUID(), name: "Consulta privada" },
          label: "Consulta privada",
        },
      ]),
    );
    state.userId = "user-b";
    mount();
    await screen.findByRole("heading", { name: "Seguimiento comercial" });
    expect(screen.queryByText("Consulta privada")).toBeNull();
  });
});
