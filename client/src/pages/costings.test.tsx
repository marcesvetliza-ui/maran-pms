import {
  render,
  screen,
  waitFor,
  fireEvent,
  cleanup,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import CostingsPage from "./costings";
import { CostingsEntry } from "@/components/costings-entry";
import {
  COSTINGS as P,
  calculateCosting,
  emptyCosting,
} from "@shared/costings";
const access = vi.hoisted(() => ({ keys: [] as string[] }));
vi.mock("@/App", () => ({
  useAuth: () => ({
    hasPermission: (key: string) => access.keys.includes(key),
  }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
const document = {
  ...emptyCosting(),
  title: "Cena de prueba",
  people: 10,
  lines: [
    {
      key: "line-1",
      categoryId: "food",
      categoryName: "Cocina",
      catalogItemId: null,
      name: "Menú",
      mode: "per_person" as const,
      quantity: "1",
      multiplier: "1",
      unit: "unidad",
      unitCost: "100",
      taxTreatment: "effective" as const,
      costVatPercent: "21",
    },
  ],
};
let responseLost = false;
let catalogCategoryName = "Cocina";
let catalogCategoryActive = true;
const calls: { method: string; url: string; body: any }[] = [];
const id = "c98c4e21-5c42-4f63-9fba-8136e813df07";
const detail = () => ({
  id,
  version: 1,
  document,
  totals: calculateCosting(document),
  history: [
    { version: 1, actor_name: "Operador", created_at: "2026-12-10T02:00:00Z" },
  ],
});
function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <CostingsPage />
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  access.keys = Object.values(P);
  calls.length = 0;
  responseLost = false;
  catalogCategoryName = "Cocina";
  catalogCategoryActive = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: any, options: any = {}) => {
      const method = options.method || "GET",
        body = options.body ? JSON.parse(options.body) : null;
      calls.push({ method, url: String(url), body });
      let result: any;
      if (method !== "GET") {
        if (responseLost) {
          responseLost = false;
          return new Response("<html>Proxy timed out</html>", {
            status: 502,
            headers: { "content-type": "text/html" },
          });
        }
        result = { ...detail(), document: body.document || document };
      } else if (String(url).includes("/catalog"))
        result = {
          categories: [
            {
              id: "food",
              name: catalogCategoryName,
              active: catalogCategoryActive,
              version: 1,
            },
          ],
          items: [],
        };
      else if (String(url).includes("?"))
        result = {
          items: [
            {
              ...detail(),
              title: document.title,
              status: "draft",
              updated_at: "2026-12-10T02:00:00Z",
              updated_by_name: "Operador",
            },
          ],
          total: 1,
          page: 1,
        };
      else result = detail();
      return new Response(JSON.stringify(result), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
describe("Costeador: independent entry, permissions and safe writes", () => {
  it("keeps the saved category name when adding an item after a catalog rename", async () => {
    catalogCategoryName = "Cocina renovada";
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Abrir" }));
    await screen.findByDisplayValue("Cena de prueba");
    fireEvent.click(screen.getByRole("button", { name: "Agregar ítem" }));
    fireEvent.change(screen.getByLabelText("Nombre del ítem libre"), {
      target: { value: "Extra" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Agregar al costeo" }));
    fireEvent.change(screen.getByLabelText("Costo de Extra"), {
      target: { value: "0" },
    });
    expect(screen.getByTestId("costing-total")).toHaveTextContent("1.000,00");
    fireEvent.click(
      screen.getByRole("button", { name: "Guardar nueva versión" }),
    );
    await waitFor(() =>
      expect(calls.some((c) => c.method === "PUT")).toBe(true),
    );
    expect(
      calls
        .find((c) => c.method === "PUT")!
        .body.document.lines.map((l: any) => l.categoryName),
    ).toEqual(["Cocina", "Cocina"]);
  });
  it("conserva la categoría histórica editable pero no ofrece agregar ítems cuando fue desactivada", async () => {
    catalogCategoryActive = false;
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Abrir" }));
    await screen.findByDisplayValue("Cena de prueba");
    expect(
      screen.getByRole("button", { name: "Agregar ítem en Cocina" }),
    ).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Costo de Menú"), {
      target: { value: "110" },
    });
    expect(screen.getByTestId("costing-total")).toHaveTextContent("1.100,00");
    expect(
      screen.getByRole("button", { name: "Guardar nueva versión" }),
    ).toBeEnabled();
  });
  it("does not load private costs without the dedicated view permission", () => {
    access.keys = [];
    mount();
    expect(screen.getByRole("alert")).toHaveTextContent(/permiso/);
    expect(calls).toHaveLength(0);
  });
  it("offers a standalone tool without quote identifiers or customer actions", () => {
    render(<CostingsEntry />);
    expect(screen.getByRole("link", { name: "Costeador" })).toHaveAttribute(
      "href",
      "/presupuestos/costeos",
    );
    expect(screen.queryByText(/Crear presupuesto/)).not.toBeInTheDocument();
  });
  it("allows read-only access but hides saving, duplication and catalog editing", async () => {
    access.keys = [P.view];
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Abrir" }));
    await screen.findByDisplayValue("Cena de prueba");
    expect(screen.getByLabelText("Invitados")).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Guardar nueva versión" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Duplicar" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Catálogo de costeo" }));
    await screen.findByText("Cocina");
    expect(
      screen.queryByRole("button", { name: "Nueva categoría" }),
    ).not.toBeInTheDocument();
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });
  it("recalculates the price locally and preserves idempotency across an uncertain response", async () => {
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Abrir" }));
    await screen.findByDisplayValue("Cena de prueba");
    fireEvent.change(screen.getByLabelText("Invitados"), {
      target: { value: "20" },
    });
    expect(screen.getByTestId("costing-total")).toHaveTextContent("2.000,00");
    responseLost = true;
    fireEvent.click(
      screen.getByRole("button", { name: "Guardar nueva versión" }),
    );
    await screen.findByRole("button", {
      name: "Reintentar guardado pendiente",
    });
    expect(screen.getByLabelText("Invitados")).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Reintentar guardado pendiente" }),
    );
    await waitFor(() =>
      expect(calls.filter((c) => c.method === "PUT")).toHaveLength(2),
    );
    const writes = calls.filter((c) => c.method === "PUT");
    expect(writes[0].body.requestId).toBe(writes[1].body.requestId);
    expect(writes[0].body.document.people).toBe(20);
    expect(calls.every((c) => c.url.startsWith("/api/costings"))).toBe(true);
  });
});
