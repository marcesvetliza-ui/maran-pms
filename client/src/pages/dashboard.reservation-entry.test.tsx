import { render, screen, cleanup } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const auth = vi.hoisted(() => ({ allowed: true }));
vi.mock("@/App", () => ({
  useAuth: () => ({
    user: { id: "entry-test", role: "reception" },
    hasPermission: (key: string) =>
      key === "sidebar:/" || key === "sidebar:/check-in" || (auth.allowed && key === "sidebar:/reservations"),
  }),
}));
import Dashboard from "./dashboard";
let client: QueryClient;
beforeEach(() => {
  auth.allowed = true;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url === "/api/dashboard/personal" ? {version:1,cards:[{id:"quick",visible:true},{id:"arrivals",visible:false},{id:"recent",visible:false},{id:"cancelled",visible:false}]} : [])));
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, queryFn: async () => [] } },
  });
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.unstubAllGlobals();
});
function mount() {
  render(
    <QueryClientProvider client={client}>
      <Dashboard />
    </QueryClientProvider>,
  );
}
it("sends the dashboard creation shortcut to the standard reservations form", async () => {
  mount();
  expect(await screen.findByTestId("action-new-reservation")).toHaveAttribute(
    "href",
    "/reservations?new=1",
  );
  expect(document.querySelector('a[href="/new-reservation"]')).toBeNull();
});
it("does not offer that shortcut to roles without reservations permission", async () => {
  auth.allowed = false;
  mount();
  expect(
    screen.queryByTestId("action-new-reservation"),
  ).not.toBeInTheDocument();
  expect(await screen.findByTestId("action-check-in")).toBeInTheDocument();
});
