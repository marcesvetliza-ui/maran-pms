import { afterEach, beforeEach, it, expect, vi } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
const state = vi.hoisted(() => ({
  allowed: true,
  api: vi.fn(),
  toast: vi.fn(),
  invalidate: vi.fn(),
}));
vi.mock("@/App", () => ({
  useAuth: () => ({ hasPermission: () => state.allowed }),
}));
vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: state.toast }),
}));
vi.mock("@/lib/queryClient", () => ({
  apiRequest: state.api,
  queryClient: { invalidateQueries: state.invalidate },
  parseApiErrorPayload: (error: Error) => {
    try {
      return JSON.parse(error.message.replace(/^\d+:\s*/, ""));
    } catch {
      return null;
    }
  },
}));
import {
  InventoryRecipeReviewButton,
  RecipeIngredientUnitCorrection,
} from "./inventory-recipe-review";
const ingredient = {
  id: "milk-line",
  ingredientName: "Leche",
  unit: "unidad",
  quantity: "1.000",
  inventoryItemId: "milk",
};
let client: QueryClient;
beforeEach(() => {
  state.allowed = true;
  state.api.mockResolvedValue({
    json: async () => ({ unitCorrectionPending: false }),
  });
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.clearAllMocks();
});
function mount(child: React.ReactNode) {
  return render(
    <QueryClientProvider client={client}>{child}</QueryClientProvider>,
  );
}
it("corrects the existing ingredient explicitly, preserving identity and omitting price and stock fields", async () => {
  mount(<RecipeIngredientUnitCorrection ingredient={ingredient} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Corregir unidad de Leche" }),
  );
  expect(screen.getByRole("dialog")).toHaveTextContent(
    "Cambiar la unidad no convierte automáticamente la cantidad",
  );
  fireEvent.change(screen.getByLabelText("Cantidad en la unidad elegida"), {
    target: { value: "0,250" },
  });
  fireEvent.change(screen.getByLabelText("Unidad del ingrediente"), {
    target: { value: "litro" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Guardar corrección" }));
  await waitFor(() =>
    expect(state.api).toHaveBeenCalledWith(
      "PATCH",
      "/api/inventory/recipe-ingredients/milk-line/unit",
      { unit: "litro", quantity: "0.250" },
    ),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(state.api).toHaveBeenCalledTimes(1);
});
it("displays a useful API message while keeping the correction open", async () => {
  state.api.mockRejectedValueOnce(
    new Error('409: {"error":"Falta equivalencia de litro a kg"}'),
  );
  mount(<RecipeIngredientUnitCorrection ingredient={ingredient} />);
  fireEvent.click(
    screen.getByRole("button", { name: "Corregir unidad de Leche" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Guardar corrección" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Falta equivalencia de litro a kg",
  );
  expect(screen.getByRole("alert")).not.toHaveTextContent("409:");
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});
it("rechecks only the selected item and keeps the exact outstanding recipe visible", async () => {
  state.api.mockResolvedValueOnce({
    json: async () => ({
      unitCorrectionPending: true,
      unitCorrectionNote:
        "Revisá Salsa panna: Crema usa L y su origen está en kg",
    }),
  });
  mount(<InventoryRecipeReviewButton itemId="milk" />);
  fireEvent.click(
    screen.getByRole("button", { name: "Revisar y recalcular costos" }),
  );
  await screen.findByText(/Crema usa L/);
  expect(state.api).toHaveBeenCalledWith(
    "POST",
    "/api/inventory/items/milk/recheck-recipe-costs",
    {},
  );
  expect(state.toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Todavía hay una unidad por revisar" }),
  );
});
it("hides catalogue corrections from users without permission and from subrecipes", () => {
  state.allowed = false;
  const view = mount(
    <>
      <InventoryRecipeReviewButton itemId="milk" />
      <RecipeIngredientUnitCorrection ingredient={ingredient} />
    </>,
  );
  expect(screen.queryByRole("button")).toBeNull();
  state.allowed = true;
  view.rerender(
    <QueryClientProvider client={client}>
      <RecipeIngredientUnitCorrection
        ingredient={{ ...ingredient, subRecipeId: "base" }}
      />
    </QueryClientProvider>,
  );
  expect(screen.queryByRole("button")).toBeNull();
});
