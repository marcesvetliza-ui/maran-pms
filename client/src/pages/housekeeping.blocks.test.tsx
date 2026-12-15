import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryClient } from "@/lib/queryClient";
import { getArgentinaToday } from "@/lib/date-utils";
import type { MaintenanceBlock } from "@shared/schema";

vi.mock("@/App", () => ({ useAuth: () => ({ user: { role: "admin" }, hasPermission: () => true }) }));
vi.mock("@/hooks/use-bed-catalog", () => ({ useBedCatalog: () => ({ label: () => "Doble", options: [], forRoom: () => [] }) }));
vi.mock("@/components/housekeeping-preparation", () => ({ HousekeepingPreparationControl: () => null }));
vi.mock("@/components/housekeeping-task-manager", () => ({ HousekeepingTaskManager: () => null }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
import Housekeeping from "./housekeeping";

const today = getArgentinaToday();
const room = { id: "room206", roomNumber: "206", status: "dirty", floor: 2, roomType: { code: "SPAN" } };
let block: MaintenanceBlock;
let conflicts: unknown[];
let conflictFailure: boolean;
const writes = () => vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "PATCH" || init?.method === "POST");

beforeEach(() => {
  localStorage.removeItem("hk_mobile_view");
  queryClient.clear();
  block = { id: "block206", roomId: room.id, blockFrom: today, blockTo: "2098-12-31", notes: "Limpieza profunda", blockedBy: "Luciana", workOrderId: null, createdAt: null };
  conflicts = [];
  conflictFailure = false;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    let data: unknown = [];
    if (url === "/api/rooms") data = [room];
    if (url.startsWith("/api/maintenance/blocks/check-conflicts?")) {
      if (conflictFailure) return new Response("{}", { status: 500 });
      data = conflicts;
    } else if (url.startsWith("/api/maintenance/blocks?")) {
      const params = new URL(url, "http://localhost").searchParams;
      data = (!params.get("from") || block.blockTo >= params.get("from")!) && (!params.get("to") || block.blockFrom <= params.get("to")!) ? [block] : [];
    } else if (url === `/api/maintenance/blocks/${block.id}` && init?.method === "PATCH") {
      block = { ...block, ...JSON.parse(String(init.body)) };
      data = block;
    }
    if (url.startsWith("/api/housekeeping/planning?")) data = {
      date: today, today, mode: "today", asOf: "2026-12-14T12:00:00Z", unassigned: [],
      totals: { arrivals: 0, departures: 0, stays: 0, tasks: 0, completed: 0 },
      rooms: [{ ...room, active: true, currentStatus: "dirty", currentBed: "TWIN", currentBedRevision: 0, allowedBeds: [], requests: [], tasks: [] }],
    };
    return new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } });
  }));
});
afterEach(() => { queryClient.clear(); vi.unstubAllGlobals(); localStorage.removeItem("hk_mobile_view"); });
async function setup() {
  const user = userEvent.setup();
  render(<QueryClientProvider client={queryClient}><Housekeeping /></QueryClientProvider>);
  await screen.findByRole("region", { name: "Bloqueo de habitación 206" });
  return user;
}
async function openEditor(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /Editar bloqueo de habitación 206/ }));
  await screen.findByTestId("input-edit-block-notes");
}

it("shows today's block without disabling cleaning and edits the existing dates and reason", async () => {
  const user = await setup();
  expect(screen.getByText("Sucia")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Marcar Limpia" })).toBeEnabled();
  await openEditor(user);
  expect(screen.getByTestId("input-edit-block-from")).toHaveValue(today);
  expect(screen.getByTestId("input-edit-block-notes")).toHaveValue("Limpieza profunda");
  fireEvent.change(screen.getByTestId("input-edit-block-to"), { target: { value: "2098-12-30" } });
  fireEvent.change(screen.getByTestId("input-edit-block-notes"), { target: { value: "  Pintura y limpieza  " } });
  await user.click(screen.getByTestId("button-save-edit-room-block"));
  await waitFor(() => expect(writes()).toHaveLength(1));
  expect(writes()[0][0]).toBe("/api/maintenance/blocks/block206");
  expect(JSON.parse(String(writes()[0][1]?.body))).toEqual({ blockFrom: today, blockTo: "2098-12-30", notes: "Pintura y limpieza" });
  await waitFor(() => expect(within(screen.getByRole("region", { name: "Bloqueo de habitación 206", hidden: true })).getByText("Pintura y limpieza")).toBeInTheDocument());
});

it("opens the same block from date planning and labels future blocks in Today", async () => {
  block.blockFrom = "2098-12-29";
  const user = await setup();
  expect(screen.getByText("Próximo bloqueo")).toBeInTheDocument();
  await user.click(screen.getByRole("tab", { name: "Planificación por fecha" }));
  expect(screen.queryByRole("region", { name: "Bloqueo de habitación 206" })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Fecha de planificación"), { target: { value: "2098-12-29" } });
  await screen.findByRole("region", { name: "Bloqueo de habitación 206" });
  await openEditor(user);
  expect(screen.getByTestId("input-edit-block-from")).toHaveValue("2098-12-29");
  expect(writes()).toHaveLength(0);
});

it("shows the block on mobile and cancel does not write", async () => {
  const user = await setup();
  await user.click(screen.getByTestId("button-toggle-mobile-view"));
  const card = screen.getByTestId("card-mobile-room-room206");
  expect(within(card).getByText("Bloqueo por fechas")).toBeInTheDocument();
  await openEditor(user);
  fireEvent.change(screen.getByTestId("input-edit-block-notes"), { target: { value: "No guardar" } });
  await user.click(screen.getByTestId("button-edit-room-block"));
  expect(screen.queryByTestId("input-edit-block-notes")).not.toBeInTheDocument();
  expect(writes()).toHaveLength(0);
  expect(block.notes).toBe("Limpieza profunda");
});

it("keeps the conflict confirmation and saves the edited reason only after confirming", async () => {
  conflicts = [{ id: "stay", guestName: "Huésped de prueba", checkInDate: today, checkOutDate: "2098-12-31", status: "confirmed" }];
  const user = await setup();
  await openEditor(user);
  fireEvent.change(screen.getByTestId("input-edit-block-notes"), { target: { value: "Motivo corregido" } });
  await user.click(screen.getByTestId("button-save-edit-room-block"));
  await screen.findByText("Reservas activas en esa habitación");
  expect(writes()).toHaveLength(0);
  await user.click(screen.getByTestId("button-block-conflict-cancel"));
  expect(screen.getByTestId("input-edit-block-notes")).toHaveValue("Motivo corregido");
  expect(writes()).toHaveLength(0);
  await user.click(screen.getByTestId("button-save-edit-room-block"));
  await user.click(await screen.findByTestId("button-block-conflict-confirm"));
  await waitFor(() => expect(writes()).toHaveLength(1));
  expect(JSON.parse(String(writes()[0][1]?.body)).notes).toBe("Motivo corregido");
});

it("keeps edits and does not write when conflict verification fails or the reason is empty", async () => {
  conflictFailure = true;
  const user = await setup();
  await openEditor(user);
  fireEvent.change(screen.getByTestId("input-edit-block-notes"), { target: { value: "   " } });
  expect(screen.getByTestId("button-save-edit-room-block")).toBeDisabled();
  fireEvent.change(screen.getByTestId("input-edit-block-notes"), { target: { value: "Revisar pintura" } });
  await user.click(screen.getByTestId("button-save-edit-room-block"));
  await waitFor(() => expect(screen.getByTestId("button-save-edit-room-block")).toBeEnabled());
  expect(screen.getByTestId("input-edit-block-notes")).toHaveValue("Revisar pintura");
  expect(writes()).toHaveLength(0);
});
