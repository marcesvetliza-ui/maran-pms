import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RevertCheckout } from "./revert-checkout";
const permissions = vi.hoisted(() => ({ allowed: true }));
vi.mock("@/App", () => ({
  useAuth: () => ({ hasPermission: () => permissions.allowed }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
beforeEach(() => {
  permissions.allowed = true;
});
afterEach(() => vi.unstubAllGlobals());
function mount() {
  const onComplete = vi.fn();
  render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: {
            queries: { retry: false },
            mutations: { retry: false },
          },
        })
      }
    >
      <RevertCheckout
        reservationId="closed-group-stay"
        onComplete={onComplete}
      />
    </QueryClientProvider>,
  );
  return { onComplete };
}
it("keeps the action visible and explains why a historical departure cannot be reversed", async () => {
  const fetch = vi.fn(async (_path: unknown, _options?: RequestInit) =>
    Response.json({
      allowed: false,
      reason: "La estadía original ya no está vigente.",
    }),
  );
  vi.stubGlobal("fetch", fetch);
  mount();
  await userEvent.click(
    screen.getByRole("button", { name: "Revertir check-out" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "ya no está vigente",
  );
  expect(
    screen.getByRole("button", { name: "Confirmar reversión" }),
  ).toBeDisabled();
  expect(fetch.mock.calls.every((call) => call[1]?.method !== "POST")).toBe(
    true,
  );
});
it("requires confirmation to restore a group guest whose stay is still current", async () => {
  const writes: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path, options) => {
      if (options?.method === "POST") {
        writes.push(String(path));
        return Response.json({ success: true });
      }
      return Response.json({ allowed: true, window: "active_stay" });
    }),
  );
  const { onComplete } = mount();
  await userEvent.click(
    screen.getByRole("button", { name: "Revertir check-out" }),
  );
  expect(screen.getByRole("alertdialog")).toHaveTextContent(
    "Se conservan las fechas, tarifas, facturas y cobros",
  );
  expect(writes).toHaveLength(0);
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Confirmar reversión" }),
    ).toBeEnabled(),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Confirmar reversión" }),
  );
  await waitFor(() => expect(onComplete).toHaveBeenCalledOnce());
  expect(writes).toEqual(["/api/reservations/closed-group-stay/undo-checkout"]);
});
it("shows a verification failure and permits a read retry before enabling reinstatement", async () => {
  let available = false;
  const fetch = vi.fn(async (_path: unknown, _options?: RequestInit) => {
    if (!available) throw new Error("No se pudo consultar la salida");
    return Response.json({ allowed: true });
  });
  vi.stubGlobal("fetch", fetch);
  mount();
  await userEvent.click(
    screen.getByRole("button", { name: "Revertir check-out" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "No se pudo consultar",
  );
  expect(
    screen.getByRole("button", { name: "Confirmar reversión" }),
  ).toBeDisabled();
  available = true;
  await userEvent.click(
    screen.getByRole("button", { name: "Volver a verificar" }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Confirmar reversión" }),
    ).toBeEnabled(),
  );
  expect(fetch.mock.calls.every((call) => call[1]?.method !== "POST")).toBe(
    true,
  );
});
it("preserves the existing reinstatement permission", () => {
  permissions.allowed = false;
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  mount();
  expect(
    screen.queryByRole("button", { name: "Revertir check-out" }),
  ).not.toBeInTheDocument();
  expect(fetch).not.toHaveBeenCalled();
});
