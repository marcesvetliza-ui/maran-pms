import { QueryClientProvider } from "@tanstack/react-query";
import {
  render,
  screen,
  within,
  waitFor,
  cleanup,
  fireEvent,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import {
  EQUIPMENT_MANAGE,
  type MaintenanceEquipment,
} from "@shared/maintenanceEquipment";
import { MAINTENANCE_REQUEST_CREATE } from "@shared/maintenanceRequests";
const state = vi.hoisted(() => ({
  keys: new Set<string>(),
  calls: [] as any[],
  fail: false,
  toast: vi.fn(),
}));
vi.mock("@/App", () => ({
  useAuth: () => ({ hasPermission: (key: string) => state.keys.has(key) }),
}));
vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: state.toast }),
}));
import { queryClient } from "@/lib/queryClient";
import {
  MaintenanceEquipmentTab,
  WorkOrderEquipment,
} from "./maintenance-equipment";
let equipment: MaintenanceEquipment, current: MaintenanceEquipment | null;
const rooms = [{ id: "room-1", roomNumber: "101" }];
beforeEach(() => {
  queryClient.clear();
  state.keys = new Set([EQUIPMENT_MANAGE, MAINTENANCE_REQUEST_CREATE]);
  state.calls = [];
  state.fail = false;
  state.toast.mockClear();
  equipment = {
    id: "equipment-1",
    code: "EQ-000001",
    name: "Bomba principal",
    roomId: null,
    roomNumber: null,
    location: "Sala de máquinas",
    category: "Agua",
    brand: null,
    model: null,
    serialNumber: null,
    status: "operational",
    notes: null,
    version: 1,
    createdAt: "2026-12-09T13:00:00Z",
    updatedAt: "2026-12-09T13:00:00Z",
  };
  current = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: any, init?: RequestInit) => {
      const path = String(input),
        method = init?.method || "GET",
        body = init?.body ? JSON.parse(String(init.body)) : null;
      state.calls.push({ path, method, body });
      let result: any = null;
      if (method === "GET") {
        if (path === "/api/maintenance/equipment") result = [equipment];
        else if (path === "/api/maintenance/equipment/equipment-1")
          result = {
            equipment,
            orders: [],
            events: [
              {
                id: "1",
                kind: "edited",
                actor: "Técnico",
                createdAt: equipment.updatedAt,
                before: { location: "Terraza" },
                after: { location: "Sala de máquinas" },
              },
            ],
          };
        else if (path === "/api/maintenance/work-orders/order-1/equipment")
          result = current;
      } else if (state.fail)
        return new Response(JSON.stringify({ message: "No se pudo guardar" }), {
          status: 503,
          headers: { "content-type": "application/json" },
        });
      else if (path === "/api/maintenance/work-orders/order-1/equipment") {
        current = body.equipmentId ? equipment : null;
        result = current;
      } else if (
        method === "PUT" &&
        path === "/api/maintenance/equipment/equipment-1"
      ) {
        equipment = { ...equipment, ...body, version: equipment.version + 1 };
        result = equipment;
      } else result = { id: "created" };
      return new Response(JSON.stringify(result), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
});
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
});
function mount(
  ui = <MaintenanceEquipmentTab rooms={rooms} onOpenOrder={vi.fn()} />,
) {
  return render(
    <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>,
  );
}
it("shows location and movement history, and edits only the ficha input plus its concurrency version", async () => {
  mount();
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: /Bomba principal/ }),
  );
  const detail = await screen.findByRole("dialog");
  expect(
    await within(detail).findByText("Terraza → Sala de máquinas", {
      exact: false,
    }),
  ).toBeInTheDocument();
  await user.click(
    within(detail).getByRole("button", { name: "Editar ficha" }),
  );
  const editor = screen.getAllByRole("dialog").at(-1)!;
  const location = within(editor).getByLabelText("Ubicación / sector");
  await user.clear(location);
  await user.type(location, "Terraza");
  fireEvent.submit(
    within(editor)
      .getByRole("button", { name: "Guardar ficha" })
      .closest("form")!,
  );
  await waitFor(() =>
    expect(state.calls.some((c) => c.method === "PUT")).toBe(true),
  );
  const saved = state.calls.find((c) => c.method === "PUT");
  expect(saved.body).toMatchObject({
    name: "Bomba principal",
    location: "Terraza",
    version: 1,
  });
  expect(saved.body).not.toHaveProperty("code");
  expect(saved.body).not.toHaveProperty("id");
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Editar EQ-000001" }),
    ).not.toBeInTheDocument(),
  );
});
it("validates the minimum ficha fields without creating incomplete equipment", async () => {
  mount();
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Nuevo equipo" }));
  const dialog = screen.getByRole("dialog");
  await user.type(within(dialog).getByLabelText("Nombre *"), "Ventilador");
  fireEvent.submit(
    within(dialog)
      .getByRole("button", { name: "Guardar ficha" })
      .closest("form")!,
  );
  await waitFor(() =>
    expect(state.toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: "destructive" }),
    ),
  );
  expect(state.calls.filter((c) => c.method !== "GET")).toHaveLength(0);
  await user.type(
    within(dialog).getByLabelText("Ubicación / sector"),
    "Recepción",
  );
  fireEvent.submit(
    within(dialog)
      .getByRole("button", { name: "Guardar ficha" })
      .closest("form")!,
  );
  await waitFor(() =>
    expect(state.calls.filter((c) => c.method === "POST")).toHaveLength(1),
  );
  expect(state.calls.find((c) => c.method === "POST").body).toMatchObject({
    name: "Ventilador",
    location: "Recepción",
    status: "operational",
  });
});
it("keeps view-only access and hides management and order actions independently", async () => {
  state.keys.clear();
  mount();
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: /Bomba principal/ }),
  );
  const detail = screen.getByRole("dialog");
  await within(detail).findByText("Operativo");
  expect(
    screen.queryByRole("button", { name: "Nuevo equipo" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Editar ficha" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Nueva orden para este equipo" }),
  ).not.toBeInTheDocument();
  expect(state.calls.every((c) => c.method === "GET")).toBe(true);
});
it("allows optional linking and unlinking of an existing order without editing its room or accounting fields", async () => {
  mount(<WorkOrderEquipment orderId="order-1" />);
  const user = userEvent.setup();
  const select = await screen.findByLabelText("Equipo o instalación");
  await waitFor(() => expect(select).not.toBeDisabled());
  await user.selectOptions(select, "equipment-1");
  await waitFor(() => expect(select).toHaveValue("equipment-1"));
  await user.selectOptions(select, "");
  await waitFor(() =>
    expect(state.calls.filter((c) => c.method === "PUT")).toHaveLength(2),
  );
  expect(
    state.calls.filter((c) => c.method === "PUT").map((c) => c.body),
  ).toEqual([{ equipmentId: "equipment-1" }, { equipmentId: null }]);
});
it("preserves the new order and reuses the request identifier when an explicit retry follows an error", async () => {
  mount();
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: /Bomba principal/ }),
  );
  await user.click(
    await screen.findByRole("button", { name: "Nueva orden para este equipo" }),
  );
  const dialog = screen.getByRole("dialog", {
    name: "Nueva orden para EQ-000001",
  });
  state.fail = true;
  const form = within(dialog)
    .getByRole("button", { name: "Crear orden" })
    .closest("form")!;
  fireEvent.submit(form);
  await waitFor(() =>
    expect(state.toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: "destructive" }),
    ),
  );
  expect(within(dialog).getByLabelText("Trabajo a realizar")).toHaveValue(
    "Revisar Bomba principal",
  );
  state.fail = false;
  fireEvent.submit(form);
  await waitFor(() =>
    expect(
      screen.queryByRole("dialog", { name: "Nueva orden para EQ-000001" }),
    ).not.toBeInTheDocument(),
  );
  const writes = state.calls.filter((c) => c.method === "POST");
  expect(writes).toHaveLength(2);
  expect(writes[0].body.requestId).toBe(writes[1].body.requestId);
  expect(Object.keys(writes[0].body).sort()).toEqual([
    "description",
    "priority",
    "requestId",
    "title",
  ]);
});
