import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import CheckOutPage from "./check-out";
vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: vi.fn(), toasts: [] }),
}));
vi.mock("@/components/PrefacturaDialog", () => ({
  PrefacturaDialog: () => null,
}));
const absent = {
  id: "absent",
  reservationCode: "RES-PRUEBA",
  status: "confirmed",
  checkInDate: "2026-12-02",
  checkOutDate: "2026-12-04",
  nights: 2,
  numberOfGuests: 2,
  baseRatePerNight: "170000.00",
  finalRatePerNight: "147000.00",
  totalRoomAmount: "294000.00",
  guest: {
    firstName: "Persona",
    lastName: "de Prueba",
    phone: "123456",
    email: "fixture@example.invalid",
  },
  room: { roomNumber: "904", roomType: { name: "Ejecutiva" } },
  ratePlan: { name: "Tarifa acordada" },
  notes: "PAGA PAX\nSin llegada registrada",
};
let departures: any[], noShows: any[];
beforeEach(() => {
  vi.setSystemTime(new Date("2026-12-04T15:00:00Z"));
  queryClient.clear();
  departures = [];
  noShows = [absent];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: any) =>
      Response.json(
        String(input).endsWith("/api/dashboard/departures")
          ? departures
          : String(input).endsWith("/api/reservations/no-shows")
            ? noShows
            : [],
      ),
    ),
  );
});
afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
function mount() {
  render(
    <QueryClientProvider client={queryClient}>
      <CheckOutPage />
    </QueryClientProvider>,
  );
}
it("excluye de Salidas reservas sin check-in aun si llegan en una respuesta anterior y no las ofrece al cierre masivo", async () => {
  departures = [{ ...absent, checkOutDate: "2026-12-03" }];
  mount();
  expect(
    await screen.findByText("No hay check-outs pendientes"),
  ).toBeInTheDocument();
  expect(screen.queryByTestId("checkout-card-absent")).not.toBeInTheDocument();
  expect(
    screen.queryByTestId("button-overdue-checkouts"),
  ).not.toBeInTheDocument();
});
it("mantiene en Salidas a los alojados con salida hoy o vencida y excluye las salidas futuras del listado del día", async () => {
  departures = [
    absent,
    { ...absent, id: "staying", status: "checked_in" },
    {
      ...absent,
      id: "overdue",
      status: "checked_in",
      checkOutDate: "2026-12-03",
    },
    {
      ...absent,
      id: "future",
      status: "checked_in",
      checkOutDate: "2026-12-06",
    },
  ];
  mount();
  expect(
    await screen.findByTestId("checkout-card-staying"),
  ).toBeInTheDocument();
  expect(screen.getByTestId("checkout-card-overdue")).toBeInTheDocument();
  expect(screen.getByTestId("badge-active-count")).toHaveTextContent(
    "2 pendientes",
  );
  expect(screen.queryByTestId("checkout-card-absent")).not.toBeInTheDocument();
  expect(screen.queryByTestId("checkout-card-future")).not.toBeInTheDocument();
});
it("muestra en No Shows el huésped, contacto, categoría, fechas, tarifa, total, código y notas del formato habitual de reservas", async () => {
  const user = userEvent.setup();
  mount();
  await user.click(screen.getByRole("tab", { name: /No Shows/ }));
  const card = within(await screen.findByTestId("noshow-card-absent"));
  for (const text of [
    "de Prueba Persona",
    "123456",
    "904",
    "Ejecutiva",
    "Check-in: 02/12/2026",
    "Check-out: 04/12/2026",
    "2 huésped(es) · 2 noche(s)",
    "RES-PRUEBA",
    "Plan tarifario: Tarifa acordada",
  ])
    expect(card.getByText(text)).toBeInTheDocument();
  expect(card.getByText(/Tarifa\/noche:/)).toHaveTextContent("$147.000,00");
  expect(card.getByTestId("noshow-accommodation-absent")).toHaveTextContent(
    "$294.000,00",
  );
  expect(card.getByText(/PAGA PAX/)).toHaveTextContent(
    "Sin llegada registrada",
  );
  expect(
    vi
      .mocked(fetch)
      .mock.calls.every(([, init]) => !init?.method || init.method === "GET"),
  ).toBe(true);
});
it("conserva los importes cero de canjes y distingue una tarifa realmente no informada", async () => {
  noShows = [
    {
      ...absent,
      id: "exchange",
      finalRatePerNight: "0.00",
      totalRoomAmount: "0.00",
      notes: "[Tarifa $0: CANJE]",
    },
    {
      ...absent,
      id: "unknown",
      baseRatePerNight: null,
      finalRatePerNight: null,
      totalRoomAmount: null,
    },
  ];
  const user = userEvent.setup();
  mount();
  await user.click(screen.getByRole("tab", { name: /No Shows/ }));
  const card = within(await screen.findByTestId("noshow-card-exchange"));
  expect(card.getByText(/Tarifa\/noche:/)).toHaveTextContent("$0,00");
  expect(card.getByTestId("noshow-accommodation-exchange")).toHaveTextContent(
    "$0,00",
  );
  expect(card.getByText("[Tarifa $0: CANJE]")).toBeInTheDocument();
  const unknown = within(screen.getByTestId("noshow-card-unknown"));
  expect(unknown.getByText(/Tarifa\/noche:/)).toHaveTextContent("Sin informar");
  expect(unknown.getByTestId("noshow-accommodation-unknown")).toHaveTextContent(
    "Sin informar",
  );
});
it("identifica al huésped en la confirmación y cancelar no cierra el no-show", async () => {
  const user = userEvent.setup();
  mount();
  await user.click(screen.getByRole("tab", { name: /No Shows/ }));
  await user.click(await screen.findByTestId("noshow-without-charge-absent"));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText("de Prueba Persona")).toBeInTheDocument();
  expect(dialog.getByText("904")).toBeInTheDocument();
  fireEvent.click(dialog.getByRole("button", { name: "Cancelar" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(
    vi
      .mocked(fetch)
      .mock.calls.every(([, init]) => !init?.method || init.method === "GET"),
  ).toBe(true);
});
