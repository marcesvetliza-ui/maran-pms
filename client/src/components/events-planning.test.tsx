import { afterEach, describe, it, expect, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { EventsPlanning } from "./events-planning";
import { EventRoomPicker } from "./event-room-picker";
const mobile = vi.hoisted(() => ({ value: false }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => mobile.value }));
const rooms = [{ id: "m", name: "Ala Mitre", isActive: "true" }, { id: "r", name: "Ala Rivadavia", isActive: "true" }, { id: "s", name: "Rosedal", isActive: "true" }];
const event = { id: "e", name: "Jornada anual", contactName: "Julia", eventRoomId: "m", eventRoomIds: ["m", "r"], startDate: "2031-06-10", endDate: "2031-06-10", startTime: "09:00", endTime: "13:00", status: "confirmed", eventType: "corporate", attendees: 80 };
const data = { events: { e: event }, cellEvents: { m: { "2031-06-10": ["e"] }, r: { "2031-06-10": ["e"] } } };
const props = { rooms, data, weekStart: new Date(2031, 5, 10), onDateChange: vi.fn(), onOpenEvent: vi.fn(), onCreate: vi.fn(), onNew: vi.fn() };
afterEach(() => { cleanup(); mobile.value = false; vi.clearAllMocks(); });
describe("event planning", () => {
  it("counts a multi-room event once, shows actual hours and attendance, and opens the same event from either row", async () => {
    render(<EventsPlanning {...props} />);
    expect(screen.getByText(/1 evento ·/)).toBeInTheDocument();
    expect(screen.getAllByText("09:00–13:00")).toHaveLength(2);
    expect(screen.getAllByText("80")).toHaveLength(2);
    await userEvent.click(screen.getAllByTestId("event-e")[1]);
    expect(props.onOpenEvent).toHaveBeenCalledWith("e");
    await userEvent.selectOptions(screen.getByLabelText("Filtrar por salón"), "s");
    expect(screen.queryByText("Jornada anual")).toBeNull();
  });
  it("uses agenda on mobile and keeps a multi-room event in one agenda card", async () => {
    mobile.value = true; render(<EventsPlanning {...props} />);
    expect(screen.getByTestId("events-agenda")).toBeInTheDocument();
    expect(screen.getAllByTestId("event-e")).toHaveLength(1);
    expect(screen.getByText("Ala Mitre · Ala Rivadavia")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Buscar evento o contacto"), "sin coincidencia");
    expect(screen.queryByTestId("event-e")).toBeNull();
  });
  it("does not present a failed availability request as an empty planning", () => {
    render(<EventsPlanning {...props} error />);
    expect(screen.getByRole("alert")).toHaveTextContent("La disponibilidad no está confirmada");
    expect(screen.queryByTestId("events-week")).toBeNull();
  });
  it("selects several spaces and offers the Parque Urquiza shortcut without creating another event", async () => {
    const change = vi.fn(), user = userEvent.setup();
    function Picker() { const [ids, setIds] = useState(["s"]);return <EventRoomPicker rooms={rooms} value={ids} onChange={ids => { change(ids);setIds(ids); }} />; }
    render(<Picker />);
    await user.click(screen.getByRole("button", { name: /Parque Urquiza/ }));
    expect(change).toHaveBeenCalledWith(["s", "m", "r"]);
    expect(screen.getByRole("checkbox", { name: /Ala Mitre/ })).toBeChecked();
    await user.click(screen.getByRole("checkbox", { name: /Ala Mitre/ }));
    expect(change).toHaveBeenLastCalledWith(["s", "r"]);
  });
  it("shows both wings as included when Parque Urquiza is selected, without adding duplicate selections", () => {
    render(<EventRoomPicker rooms={[...rooms, { id: "p", name: "Parque Urquiza", componentRoomIds: ["m", "r"] }]} value={["p", "s"]} onChange={vi.fn()} />);
    expect(screen.getByRole("checkbox", { name: "Ala Mitre" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Ala Mitre" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Ala Rivadavia" })).toBeChecked();
    expect(screen.getAllByText("Incluido en Parque Urquiza")).toHaveLength(2);
  });
});
