import {
  render,
  screen,
  cleanup,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { PackageFormDialog } from "./packages";
const toast = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast, toasts: [] }),
}));
vi.mock("@/components/inclusion-rules-editor", () => ({
  InclusionTemplateEditor: () => null,
}));
const types = [{ id: "premium", name: "Premium", maxOccupancy: 3 }];
const pkg = {
  id: "pkg",
  code: "PKG",
  name: "Escapada",
  nights: 2,
  basePrice: "1000.00",
  status: "active",
  items: [
    {
      id: "item",
      itemType: "dinner",
      description: "Cena",
      quantity: 2,
      unitValue: "20.00",
    },
  ],
  roomPrices: [
    {
      id: "rp",
      roomTypeId: "premium",
      price: "1600.00",
      extraAmount: "0.00",
      occupancyPrices: { "2": "2100.00" },
    },
  ],
};
function mount(data: any = pkg) {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        queryFn: async ({ queryKey }) =>
          (await fetch(String(queryKey[0]))).json(),
      },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <PackageFormDialog
        pkg={data}
        open
        onOpenChange={vi.fn()}
        onSuccess={vi.fn()}
      />
    </QueryClientProvider>,
  );
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it("crea un paquete con un servicio sin descripción y conserva los precios por ocupación", async () => {
  const writes: any[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: any, init: any) => {
    if (init?.method === "POST") {
      writes.push(JSON.parse(init.body));
      return Response.json({ id: "new-package" });
    }
    return Response.json(types);
  }));
  const user = userEvent.setup();
  mount(null);
  await user.type(screen.getByTestId("input-package-name"), "Escapada de prueba");
  await user.type(screen.getByTestId("input-package-price"), "214000");
  await user.click(screen.getByTestId("button-add-package-item"));
  await user.click(screen.getByTestId("button-add-package-item"));
  await user.type(screen.getByTestId("input-item-description-1"), "Obsequio especial");
  await user.click(screen.getByTestId("button-add-room-price"));
  await user.click(screen.getByTestId("select-room-price-type-0"));
  await user.click(await screen.findByRole("option", { name: "Premium" }));
  await user.type(await screen.findByLabelText("Premium · 1 persona"), "214000");
  await user.type(screen.getByLabelText("Premium · 2 personas"), "254000");
  await user.type(screen.getByLabelText("Premium · 3 personas"), "268000");
  await user.click(screen.getByTestId("button-save-package"));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0].items).toEqual([
    { itemType: "breakfast", description: "Desayuno", quantity: 1, unitValue: null },
    { itemType: "breakfast", description: "Obsequio especial", quantity: 1, unitValue: null },
  ]);
  expect(writes[0].roomPrices[0].occupancyPrices).toEqual({ "1": "214000.00", "2": "254000.00", "3": "268000.00" });
});
it("edita ocupaciones en un único guardado y conserva el total general y los IDs anteriores", async () => {
  const writes: any[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: any, init: any) => {
      if (init?.method === "PATCH") {
        writes.push(JSON.parse(init.body));
        return Response.json(pkg);
      }
      return Response.json(types);
    }),
  );
  const user = userEvent.setup();
  mount();
  await screen.findByLabelText("Premium · 1 persona");
  await user.type(screen.getByLabelText("Premium · 1 persona"), "1200");
  await user.clear(screen.getByLabelText("Premium · 2 personas"));
  await user.type(screen.getByLabelText("Premium · 2 personas"), "2300");
  await user.click(screen.getByTestId("button-save-package"));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0].roomPrices).toEqual([
    {
      id: "rp",
      roomTypeId: "premium",
      price: "1600.00",
      extraAmount: "600.00",
      occupancyPrices: { "1": "1200.00", "2": "2300.00" },
    },
  ]);
  expect(writes[0].items[0]).toMatchObject({ id: "item", unitValue: "20.00" });
  expect(
    vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "DELETE"),
  ).toBe(false);
});
it("admite una tarifa cero explícita y deja el resto en el precio general", async () => {
  const writes: any[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: any, init: any) => {
      if (init?.method === "PATCH") {
        writes.push(JSON.parse(init.body));
        return Response.json(pkg);
      }
      return Response.json(types);
    }),
  );
  const user = userEvent.setup();
  mount();
  await screen.findByLabelText("Premium · 1 persona");
  fireEvent.change(screen.getByLabelText("Premium · 1 persona"), {
    target: { value: "0" },
  });
  fireEvent.change(screen.getByLabelText("Premium · 2 personas"), {
    target: { value: "" },
  });
  await user.click(screen.getByTestId("button-save-package"));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0].roomPrices[0].occupancyPrices).toEqual({ "1": "0.00" });
});
it("un precio inválido no envía cambios parciales ni borra el formulario", async () => {
  const writes: any[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: any, init: any) => {
      if (init?.method) writes.push(init);
      return Response.json(types);
    }),
  );
  const user = userEvent.setup();
  mount();
  await screen.findByLabelText("Premium · 1 persona");
  fireEvent.change(screen.getByLabelText("Premium · 1 persona"), {
    target: { value: "-1" },
  });
  await user.click(screen.getByTestId("button-save-package"));
  expect(writes).toHaveLength(0);
  expect(toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Revisá los precios del paquete" }),
  );
  expect(screen.getByLabelText("Premium · 1 persona")).toHaveValue(-1);
});
it("conserva la edición si falla el guardado en el servidor", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: any, init: any) =>
      init?.method === "PATCH"
        ? Response.json({ error: "Falla de prueba" }, { status: 500 })
        : Response.json(types),
    ),
  );
  const user = userEvent.setup();
  mount();
  await screen.findByLabelText("Premium · 1 persona");
  await user.type(screen.getByLabelText("Premium · 1 persona"), "1500");
  await user.click(screen.getByTestId("button-save-package"));
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Error al actualizar paquete" }),
    ),
  );
  expect(screen.getByLabelText("Premium · 1 persona")).toHaveValue(1500);
  expect(screen.getByTestId("input-package-name")).toHaveValue("Escapada");
});
