import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { NEWS, areaPermission } from "@shared/internalNews";
const auth = vi.hoisted(() => ({ grants: new Set<string>() }));
vi.mock("@/App", () => ({
  useAuth: () => ({
    user: { id: "area-user", role: "restaurant" },
    hasPermission: (key: string) => auth.grants.has(key),
  }),
}));
import { AreaNewsAccess } from "./area-news-access";
let client: QueryClient;
afterEach(() => {
  cleanup();
  client?.clear();
  vi.unstubAllGlobals();
  auth.grants.clear();
});
function mount() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const paths: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      paths.push(url);
      if (url.includes("/summary"))
        return Response.json({ day: "2026-12-06", today: 3, previous: 1 });
      if (url.endsWith("/config"))
        return Response.json({
          areas: ["restaurant"],
          today: "2026-12-06",
          canOperate: false,
        });
      if (url.includes("/items?"))
        return Response.json({ items: [], total: 0, maxPages: 1 });
      return Response.json([]);
    }),
  );
  render(
    <QueryClientProvider client={client}>
      <label>
        Comanda en preparación
        <input defaultValue="Mesa 4: dos cafés" />
      </label>
      <AreaNewsAccess area="restaurant" />
    </QueryClientProvider>,
  );
  return paths;
}
it("opens a large area-scoped board and returns to the intact working screen", async () => {
  auth.grants = new Set([NEWS.view, areaPermission("restaurant")]);
  const paths = mount();
  fireEvent.change(screen.getByLabelText("Comanda en preparación"), {
    target: { value: "Mesa 4: tres cafés" },
  });
  expect(
    await screen.findByText("3 para hoy · 1 pendiente anterior"),
  ).toBeInTheDocument();
  expect(paths.some((p) => p.includes("/items?"))).toBe(false);
  fireEvent.click(
    screen.getByRole("button", { name: "Novedades de Restaurant" }),
  );
  expect(
    await screen.findByRole("dialog", { name: "Novedades de Restaurant" }),
  ).toBeInTheDocument();
  await waitFor(() =>
    expect(
      paths.some((p) => p.includes("/items?") && p.includes("area=restaurant")),
    ).toBe(true),
  );
  fireEvent.click(screen.getByRole("button", { name: "Cerrar" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Comanda en preparación")).toHaveValue(
    "Mesa 4: tres cafés",
  );
  expect(paths.every((p) => p.startsWith("/api/internal-news/"))).toBe(true);
});
it("makes no requests and exposes no access without the area permission", () => {
  auth.grants = new Set([NEWS.view]);
  const paths = mount();
  expect(
    screen.queryByRole("button", { name: /Novedades/ }),
  ).not.toBeInTheDocument();
  expect(paths).toEqual([]);
});
