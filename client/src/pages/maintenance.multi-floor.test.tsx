import { QueryClientProvider } from "@tanstack/react-query";
import {
  render,
  screen,
  within,
  cleanup,
  waitFor,
  fireEvent,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
const state = vi.hoisted(() => ({
  conflicts: {} as Record<string, any[]>,
  writes: [] as any[],
  checks: [] as string[],
  failRoom: "",
  checkError: "",
  checkFailure: "http",
  gate: null as Promise<void> | null,
  orders: [] as any[],
  toast: vi.fn(),
}));
vi.mock("@/App", () => ({
  useAuth: () => ({
    user: { id: "admin", username: "Recepción", role: "admin" },
    hasPermission: () => true,
  }),
}));
vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: state.toast }),
}));
import { queryClient } from "@/lib/queryClient";
import MaintenancePage from "./maintenance";
const rooms = [
  { id: "r0", roomNumber: "001", floor: 0, status: "available" },
  { id: "r21", roomNumber: "201", floor: 2, status: "available" },
  { id: "r22", roomNumber: "202", floor: 2, status: "available" },
  { id: "r31", roomNumber: "301", floor: 3, status: "available" },
  { id: "r41", roomNumber: "401", floor: 4, status: "available" },
  { id: "r91", roomNumber: "901", floor: 9, status: "available" },
  { id: "r1002", roomNumber: "1002", floor: 10, status: "available" },
  { id: "r111", roomNumber: "1101", floor: 11, status: "available" },
  { id: "r121", roomNumber: "1201", floor: 12, status: "available" },
];
beforeEach(() => {
  queryClient.clear();
  state.conflicts = {};
  state.writes = [];
  state.checks = [];
  state.failRoom = "";
  state.checkError = "";
  state.checkFailure = "http";
  state.gate = null;
  state.orders = [];
  state.toast.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: any, init: any) => {
      const path = String(input),
        method = init?.method || "GET";
      if (path.startsWith("/api/maintenance/blocks/check-conflicts")) {
        const roomId = new URL(path, "http://fixture.invalid").searchParams.get(
          "roomId",
        )!;
        state.checks.push(roomId);
        if (roomId === state.checkError) {
          if (state.checkFailure === "network") throw new TypeError("Failed to fetch");
          if (state.checkFailure === "shape") return Response.json({ error: "Incompatible" });
          if (state.checkFailure === "row") return Response.json([{ id: "incomplete" }]);
          return Response.json({ error: "No se pudieron consultar reservas" }, { status: 503 });
        }
        if (roomId === "r21" && state.gate) await state.gate;
        return Response.json(state.conflicts[roomId] || []);
      }
      if (method === "POST" && path === "/api/maintenance/work-orders") {
        const body = JSON.parse(init.body);
        state.writes.push(body);
        if (body.roomId === state.failRoom)
          return Response.json({ error: "Falla de prueba" }, { status: 500 });
        const order = {
          ...body,
          id: "order-" + body.roomId,
          orderCode: "OT-" + body.roomId,
          reportedAt: "2026-12-04T15:00:00Z",
          reportedBy: "Recepción",
          room: rooms.find((r) => r.id === body.roomId),
        };
        state.orders.push(order);
        return Response.json(order, { status: 201 });
      }
      if (path === "/api/rooms") return Response.json(rooms);
      if (path === "/api/maintenance/work-orders")
        return Response.json(state.orders);
      if (path === "/api/maintenance/dashboard")
        return Response.json({
          pending: state.orders.length,
          inProgress: 0,
          completedToday: 0,
          urgent: 0,
          totalStaff: 0,
          recentOrders: [],
        });
      return Response.json([]);
    }),
  );
});
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});
async function mount(floorMode = true) {
  render(
    <QueryClientProvider client={queryClient}>
      <MaintenancePage />
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(await screen.findByTestId("button-new-order"));
  await user.type(screen.getByTestId("input-order-title"), "Renovación");
  await screen.findByRole("dialog", { name: "Nueva Orden de Trabajo" });
  if (floorMode) {
    await user.click(screen.getByTestId("switch-floor-block"));
    fireEvent.change(screen.getByTestId("input-floor-block-from"), {
      target: { value: "2026-12-08" },
    });
    fireEvent.change(screen.getByTestId("input-floor-block-to"), {
      target: { value: "2026-12-10" },
    });
  }
  return user;
}
async function choose(
  user: ReturnType<typeof userEvent.setup>,
  index: number,
  floor: number,
) {
  await user.click(
    screen.getByTestId(
      index === 0 ? "select-order-floor" : `select-order-floor-${index}`,
    ),
  );
  await user.click(
    screen.getByRole("option", { name: new RegExp(`^Piso ${floor} `) }),
  );
}
async function submit(_user: ReturnType<typeof userEvent.setup>) {
  const button = screen.getByTestId("button-submit-order") as HTMLButtonElement;
  expect(button.form!.checkValidity()).toBe(true);
  // Chromium checks cover native button activation; dispatch the form event here.
  fireEvent.submit(button.form!);
}
it("bloquea ambos pisos en la misma carga, con fechas comunes y una sola orden por habitación", async () => {
  const user = await mount();
  await choose(user, 0, 2);
  await user.click(screen.getByTestId("button-add-floor"));
  await user.click(screen.getByTestId("select-order-floor-1"));
  expect(
    screen.queryByRole("option", { name: /^Piso 2 / }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("option", { name: /^Piso 3 / }));
  expect(screen.getByTestId("text-floor-block-summary")).toHaveTextContent(
    "2 pisos · 3 habitaciones",
  );
  await submit(user);
  await waitFor(() => expect(state.writes).toHaveLength(3));
  expect(state.checks.sort()).toEqual(["r21", "r22", "r31"]);
  expect(state.writes.map((r) => r.roomId).sort()).toEqual([
    "r21",
    "r22",
    "r31",
  ]);
  for (const row of state.writes)
    expect(row).toMatchObject({
      blockRoom: true,
      blockFrom: "2026-12-08",
      blockTo: "2026-12-10",
      category: "general",
      priority: "medium",
      blockedBy: "Recepción",
      assignedToId: null,
      status: "pending",
    });
  await waitFor(() =>
    expect(state.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Pisos bloqueados" }),
    ),
  );
});
it("conserva el bloqueo de un piso, incluido piso cero, sin exigir completar un selector adicional vacío", async () => {
  const user = await mount();
  await choose(user, 0, 0);
  await user.click(screen.getByTestId("button-add-floor"));
  await submit(user);
  await waitFor(() => expect(state.writes).toHaveLength(1));
  expect(state.writes[0].roomId).toBe("r0");
  expect(state.checks).toEqual(["r0"]);
});
it("quitar un piso lo excluye de las consultas y los bloqueos", async () => {
  const user = await mount();
  await choose(user, 0, 2);
  await user.click(screen.getByTestId("button-add-floor"));
  await choose(user, 1, 3);
  await user.click(screen.getByTestId("button-remove-floor-1"));
  expect(screen.getByTestId("text-floor-block-summary")).toHaveTextContent(
    "1 piso · 2 habitaciones",
  );
  await submit(user);
  await waitFor(() => expect(state.writes).toHaveLength(2));
  expect(state.checks.sort()).toEqual(["r21", "r22"]);
});
const conflict = (id: string) => [
  {
    id,
    guestName: "Huésped de prueba " + id,
    checkInDate: "2026-12-08",
    checkOutDate: "2026-12-09",
    status: "confirmed",
  },
];
it("reúne los conflictos de todos los pisos y sólo bloquea las habitaciones restantes al confirmar", async () => {
  state.conflicts = { r21: conflict("a"), r31: conflict("b") };
  const user = await mount();
  await choose(user, 0, 2);
  await user.click(screen.getByTestId("button-add-floor"));
  await choose(user, 1, 3);
  await submit(user);
  const dialog = await screen.findByRole("dialog", {
    name: "2 habitaciones con reserva activa",
  });
  expect(within(dialog).getByText("Hab. 201 · Piso 2")).toBeInTheDocument();
  expect(within(dialog).getByText("Hab. 301 · Piso 3")).toBeInTheDocument();
  expect(state.writes).toHaveLength(0);
  await user.click(screen.getByTestId("button-floor-conflict-confirm"));
  await waitFor(() => expect(state.writes).toHaveLength(1));
  expect(state.writes[0].roomId).toBe("r22");
  expect(state.writes[0].blockRoom).toBe(true);
});
it("cancelar conflictos conserva la selección y no crea órdenes, incluso si todas las habitaciones están ocupadas", async () => {
  state.conflicts = {
    r21: conflict("a"),
    r22: conflict("b"),
    r31: conflict("c"),
  };
  const user = await mount();
  await choose(user, 0, 2);
  await user.click(screen.getByTestId("button-add-floor"));
  await choose(user, 1, 3);
  await submit(user);
  await screen.findByRole("dialog", {
    name: "3 habitaciones con reserva activa",
  });
  expect(screen.getByTestId("button-floor-conflict-confirm")).toBeDisabled();
  await user.click(screen.getByTestId("button-floor-conflict-cancel"));
  expect(state.writes).toHaveLength(0);
  expect(screen.getByTestId("text-floor-block-summary")).toHaveTextContent(
    "2 pisos · 3 habitaciones",
  );
  expect(screen.getByTestId("input-floor-block-from")).toHaveValue(
    "2026-12-08",
  );
});
it("informa un fallo parcial sin anunciar éxito completo ni reenviar automáticamente órdenes", async () => {
  state.failRoom = "r22";
  const user = await mount();
  await choose(user, 0, 2);
  await user.click(screen.getByTestId("button-add-floor"));
  await choose(user, 1, 3);
  await submit(user);
  await waitFor(() =>
    expect(state.toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Bloqueo parcial",
        description: expect.stringContaining(
          "2 de 3 habitaciones bloqueadas. 1 fallaron",
        ),
      }),
    ),
  );
  expect(state.writes).toHaveLength(3);
  expect(new Set(state.writes.map((r) => r.roomId)).size).toBe(3);
});
it("conserva la creación de una orden común sin activar bloqueos", async () => {
  const user = await mount(false);
  await submit(user);
  await waitFor(() => expect(state.writes).toHaveLength(1));
  expect(state.writes[0]).toMatchObject({
    title: "Renovación",
    roomId: null,
    blockRoom: false,
  });
  expect(state.checks).toHaveLength(0);
});
it("impide un segundo envío mientras consulta los conflictos de los pisos", async () => {
  let release!: () => void;
  state.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const user = await mount();
  await choose(user, 0, 2);
  await submit(user);
  await waitFor(() =>
    expect(screen.getByTestId("button-submit-order")).toBeDisabled(),
  );
  expect(state.writes).toHaveLength(0);
  await user.click(screen.getByTestId("button-submit-order"));
  release();
  await waitFor(() => expect(state.writes).toHaveLength(2));
  expect(state.checks.sort()).toEqual(["r21", "r22"]);
});

it("permite programar todos los pisos sólo después del aviso, conservando las habitaciones con reserva para reubicar después", async () => {
  state.conflicts = { r21: conflict("a"), r31: conflict("b") };
  const user = await mount();
  await choose(user, 0, 2); await user.click(screen.getByTestId("button-add-floor")); await choose(user, 1, 3);
  await submit(user);
  const dialog = await screen.findByRole("dialog", { name: "2 habitaciones con reserva activa" });
  expect(within(dialog).getByText(/Las reservas se conservan/)).toBeInTheDocument();
  expect(state.writes).toHaveLength(0);
  await user.click(screen.getByTestId("button-floor-conflict-schedule-all"));
  await waitFor(() => expect(state.writes).toHaveLength(3));
  expect(state.writes.map(row => row.roomId).sort()).toEqual(["r21", "r22", "r31"]);
  expect(state.writes.every(row => row.blockRoom === true)).toBe(true);
});
it.each(["http", "network", "shape", "row"])("muestra una consulta %s fallida como desconocida y no bloquea silenciosamente", async kind => {
  state.checkError = "r21"; state.checkFailure = kind;
  const user = await mount(); await choose(user, 0, 2); await submit(user);
  const dialog = await screen.findByRole("dialog", { name: "No se pudieron comprobar las reservas" });
  expect(within(dialog).getByRole("alert")).toHaveTextContent("Hab. 201 · Piso 2");
  expect(within(dialog).getByRole("alert")).toHaveTextContent("No se puede afirmar que estén libres");
  expect(state.writes).toHaveLength(0);
  await user.click(screen.getByTestId("button-floor-conflict-cancel"));
  expect(state.writes).toHaveLength(0);
  expect(screen.getByTestId("text-floor-block-summary")).toHaveTextContent("1 piso · 2 habitaciones");
});
it("reúne reservas y consultas fallidas; bloquear sólo sin reservas excluye ambos casos", async () => {
  state.checkError = "r21"; state.conflicts = { r31: conflict("reserved") };
  const user = await mount(); await choose(user, 0, 2); await user.click(screen.getByTestId("button-add-floor")); await choose(user, 1, 3);
  await submit(user);
  const dialog = await screen.findByRole("dialog", { name: "1 habitación con reserva activa" });
  expect(within(dialog).getByText("Hab. 301 · Piso 3")).toBeInTheDocument();
  expect(within(dialog).getByRole("alert")).toHaveTextContent("Hab. 201 · Piso 2");
  expect(state.writes).toHaveLength(0);
  await user.click(screen.getByTestId("button-floor-conflict-confirm"));
  await waitFor(() => expect(state.writes).toHaveLength(1));
  expect(state.writes[0].roomId).toBe("r22");
});
it("permite continuar expresamente si no pudo consultar una habitación, sin convertirlo en una traba obligatoria", async () => {
  state.checkError = "r0";
  const user = await mount(); await choose(user, 0, 0); await submit(user);
  await screen.findByRole("dialog", { name: "No se pudieron comprobar las reservas" });
  expect(state.writes).toHaveLength(0);
  expect(screen.getByTestId("button-floor-conflict-confirm")).toBeDisabled();
  await user.click(screen.getByTestId("button-floor-conflict-schedule-all"));
  await waitFor(() => expect(state.writes).toHaveLength(1));
  expect(state.writes[0].roomId).toBe("r0");
});

it("avisa por la 1002 antes de programar los pisos 9, 10, 11 y 12 para el 15/12", async () => {
  state.conflicts = { r1002: [{ id: "reservation-1002", guestName: "Huésped de prueba", checkInDate: "2026-12-15", checkOutDate: "2026-12-17", status: "confirmed" }] };
  const user = await mount(); await choose(user, 0, 9);
  for (const [index, floor] of [[1, 10], [2, 11], [3, 12]]) { await user.click(screen.getByTestId("button-add-floor")); await choose(user, index, floor); }
  fireEvent.change(screen.getByTestId("input-floor-block-from"), { target: { value: "2026-12-15" } });
  fireEvent.change(screen.getByTestId("input-floor-block-to"), { target: { value: "2026-12-17" } });
  await submit(user);
  const dialog = await screen.findByRole("dialog", { name: "1 habitación con reserva activa" });
  expect(within(dialog).getByText("Hab. 1002 · Piso 10")).toBeInTheDocument();
  expect(within(dialog).getByText(/Huésped de prueba/)).toBeInTheDocument();
  expect(state.writes).toHaveLength(0);
  await user.click(screen.getByTestId("button-floor-conflict-schedule-all"));
  await waitFor(() => expect(state.writes).toHaveLength(4));
  expect(state.writes.map(row => row.roomId).sort()).toEqual(["r91", "r1002", "r111", "r121"].sort());
  expect(state.writes.every(row => row.blockFrom === "2026-12-15" && row.blockTo === "2026-12-17")).toBe(true);
});
