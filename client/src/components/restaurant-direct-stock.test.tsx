import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { it, expect, vi, afterEach } from "vitest";
vi.mock("@/App", () => ({ useAuth: () => ({ hasPermission: () => true }) }));
import { RestaurantDirectStock } from "./restaurant-direct-stock";
import { InventoryPendingConsumptions } from "./inventory-pending-consumptions";
afterEach(() => vi.unstubAllGlobals());
const mount = (node: React.ReactNode) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {node}
    </QueryClientProvider>,
  );
it("explica una unidad por venta y guarda sólo el vínculo elegido sin consumir ni cambiar costos", async () => {
  const fetcher = vi.fn(async () => new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetcher);
  mount(
    <RestaurantDirectStock
      item={{ id: "water", name: "Agua" }}
      inventoryItems={[
        {
          id: "bottle",
          name: "Botella",
          unit: "unidad",
          costPrice: "1200",
          isActive: "true",
          itemKind: "venta_directa",
        },
        {
          id: "mirror",
          name: "Plato espejo",
          unit: "unidad",
          isActive: "true",
          itemKind: "plato",
        },
      ]}
    />,
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Vincular venta directa" }),
  );
  expect(screen.queryByRole("option", { name: /espejo/ })).toBeNull();
  await userEvent.selectOptions(
    screen.getByLabelText("Producto vinculado"),
    "bottle",
  );
  expect(screen.getByText("1 unidad")).toBeInTheDocument();
  expect(
    screen.getByText(/Para copas, bochas o porciones/),
  ).toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", { name: "Guardar vínculo" }),
  );
  await waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
  expect(fetcher.mock.calls[0]).toMatchObject([
    "/api/restaurant/menu/items/water/direct-stock",
    { method: "PUT", body: JSON.stringify({ inventoryItemId: "bottle" }) },
  ]);
});
it("distingue un error histórico de una receta cargada actualmente sin reintentar el consumo al consultar", async () => {
  const fetcher = vi.fn(
    async () =>
      new Response(
        JSON.stringify([
          {
            id: "job",
            source_type: "restaurant_order",
            source_id: "order",
            error: "Falta vincular Plato sin receta: Helado con Inventario",
            lines: [
              { itemId: null, name: "Plato sin receta: Helado", quantity: 1 },
            ],
            currentMenuItems: [
              { menuItemId: "helado", name: "Helado", hasRecipe: true },
            ],
          },
        ]),
        { status: 200 },
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  mount(<InventoryPendingConsumptions area="restaurant" readOnly />);
  expect(
    await screen.findByText("Helado: receta o vínculo cargado actualmente"),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/Motivo registrado al generarse/),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Reintentar/ })).toBeNull();
  expect(fetcher).toHaveBeenCalledOnce();
});
