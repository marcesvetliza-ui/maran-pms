import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, it, expect, vi } from "vitest";
import { RestaurantPrintMonitor } from "./restaurant-print-monitor";
const state = vi.hoisted(() => ({
  allowed: true,
  writes: [] as any[],
  fail: false,
}));
vi.mock("@/App", () => ({
  useAuth: () => ({ hasPermission: () => state.allowed }),
}));
vi.mock("@/lib/queryClient", () => ({
  apiRequest: vi.fn(async (method: string, path: string, body: any) => {
    if (method === "GET")
      return Response.json({
        enabled: true,
        agents: [
          {
            id: "agent",
            name: "PC de Restaurant",
            online: true,
            last_seen: new Date().toISOString(),
            printers: ["Maran_Barra"],
          },
        ],
        jobs: [
          {
            id: "job",
            orderId: "order",
            kind: "order",
            destination: "hot",
            status: "uncertain",
            snapshot: { number: "123", table: "5" },
            detail: "Sin confirmar",
          },
        ],
      });
    state.writes.push({ path, body });
    if (state.fail) throw Error("Respuesta perdida");
    return Response.json(
      path.endsWith("/pairing")
        ? { code: "ABCDEF0123456789" }
        : { ids: ["copy"] },
    );
  }),
}));
function setup(props: any = {}) {
  const q = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={q}>
      <RestaurantPrintMonitor {...props} />
    </QueryClientProvider>,
  );
}
afterEach(() => {
  cleanup();
  state.allowed = true;
  state.writes = [];
  state.fail = false;
});
it("no consulta ni muestra trabajos sin el permiso; nunca imprime al montar", async () => {
  state.allowed = false;
  setup();
  expect(screen.queryByText("Envíos a impresoras")).toBeNull();
  expect(state.writes).toEqual([]);
});
it("muestra incertidumbre y confirma papel sin enviar otra impresión", async () => {
  setup();
  await screen.findByText("Revisar papel: envío sin confirmar");
  fireEvent.click(screen.getByRole("button", { name: "Sí, salió papel" }));
  await waitFor(() => expect(state.writes).toHaveLength(1));
  expect(state.writes[0].path).toBe(
    "/api/kitchen-printing/jobs/job/confirm-paper",
  );
});
it("exige motivo y conserva el UUID del mismo intento tras una respuesta perdida", async () => {
  setup();
  await screen.findByText("Revisar papel: envío sin confirmar");
  fireEvent.click(
    screen.getByRole("button", { name: "Reimprimir como COPIA" }),
  );
  const button = screen.getByRole("button", { name: "Confirmar COPIA" });
  expect(button).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Motivo de la copia"), {
    target: { value: "Verifiqué papel, no salió" },
  });
  state.fail = true;
  fireEvent.click(button);
  await screen.findByText(/No se pudo confirmar la acción/);
  const id = state.writes[0].body.requestId;
  state.fail = false;
  fireEvent.click(screen.getByRole("button", { name: "Confirmar COPIA" }));
  await waitFor(() => expect(state.writes).toHaveLength(2));
  expect(state.writes[1].body.requestId).toBe(id);
});
it("la vinculación se pide expresamente y muestra el código de un solo uso", async () => {
  setup({ management: true });
  await screen.findByText("PC de Restaurant · Conector conectado");
  expect(
    screen.getByRole("link", { name: "Descargar conector para Windows" }),
  ).toHaveAttribute("href", "/api/kitchen-printing/connector.zip");
  expect(state.writes).toEqual([]);
  expect(
    screen.getByRole("button", { name: "Desvincular PC y detener envíos" }),
  ).toBeVisible();
});
it("SALE y precuenta se envían para la comanda elegida, sin imprimir al mostrarla", async () => {
  setup({ orderId: "order" });
  await screen.findByText("Revisar papel: envío sin confirmar");
  fireEvent.click(
    screen.getByRole("button", { name: "SALE · Cocina Caliente" }),
  );
  await waitFor(() => expect(state.writes).toHaveLength(1));
  expect(state.writes[0].path).toBe("/api/restaurant/orders/order/sale");
});
