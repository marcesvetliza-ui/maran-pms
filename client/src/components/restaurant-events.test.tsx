import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  render,
  screen,
  waitFor,
  cleanup,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RestaurantEvents } from "./restaurant-events";
import { getArgentinaToday } from "@/lib/utils";
vi.mock("@/App", () => ({
  useAuth: () => ({ user: { id: "synthetic-user" } }),
}));
const notices = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: notices }) }));
let delayedDetail: Promise<Response> | null;
let requests: any[],
  failWrite: boolean,
  currentBookings: any[],
  currentEvent: any,
  catalogItems: any[],
  client: QueryClient,
  onOpenOrder: (id: string) => Promise<void>;
const e = {
  id: "event",
  name: "Navidad",
  date: getArgentinaToday(),
  endDate: getArgentinaToday(),
  time: "20:00",
  endTime: "23:59",
  area_id: "area",
  areaName: "Salón",
  capacity: 40,
  persons: 6,
  bookingCount: 1,
  adult_price: "100",
  child_price: "50",
  includes: "Cena con bebida",
  status: "confirmed",
};
const booking = {
  reservation_id: "booking",
  guestName: "Familia Prueba",
  phone: "123456",
  email: "",
  adult_price: "100",
  child_price: "50",
  editVersion: "a".repeat(64),
  adults: 5,
  children: 1,
  status: "confirmed",
  tables: [],
  contracted_total: "550",
  advances: "150",
  payments: [
    {
      id: "a",
      amount: "100",
      method: "efectivo",
      date: "2026-12-01T01:00:00.000Z",
      documentStatus: "completed",
      receipt: "ER-1",
      invoiceId: 1,
    },
    {
      id: "b",
      amount: "50",
      method: "transferencia",
      date: getArgentinaToday(),
      documentStatus: "completed",
      receipt: "ER-2",
      invoiceId: 2,
    },
  ],
};
beforeEach(() => {
  requests = [];
  delayedDetail = null;
  failWrite = false;
  currentBookings = [booking];
  currentEvent = {
    ...e,
    event_id: e.id,
    menu: [{ menuItemId: "product", audience: "all", quantity: 1 }],
  };
  catalogItems = [
    { id: "product", name: "Menú de prueba", isActive: "true" },
    { id: "chicken", name: "Pollo al limón", isActive: "true" },
    {
      id: "unavailable",
      name: "Pollo sin disponibilidad",
      isAvailable: "false",
    },
    { id: "inactive", name: "Pollo inactivo", isActive: "false" },
  ];
  notices.mockClear();
  sessionStorage.clear();
  onOpenOrder = vi.fn().mockResolvedValue(undefined);
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: any, options: any = {}) => {
      const url = String(input);
      const result = (data: any, status = 200) =>
        new Response(JSON.stringify(data), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      if (options.method && options.method !== "GET") {
        const body = JSON.parse(options.body || "{}");
        requests.push({ url, body });
        if (failWrite) return result({ error: "Resultado desconocido" }, 504);
        return result(
          url.endsWith("/start")
            ? { orderId: "order" }
            : url === "/api/restaurant/events/event"
              ? { id: "event" }
              : { id: "booking" },
        );
      }
      if (url.endsWith("/catalog"))
        return result({
          areas: [
            { id: "area", name: "Salón", capacity: 40, isActive: "true" },
          ],
          items: catalogItems,
        });
      if (url === "/api/restaurant/events/event" && delayedDetail)
        return delayedDetail;
      if (url === "/api/restaurant/events/event")
        return result({
          event: currentEvent,
          bookings: currentBookings,
          tables: [
            { id: "one", number: "1", capacity: 4 },
            { id: "two", number: "2", capacity: 4 },
          ],
        });
      return result([e]);
    }),
  );
});
afterEach(() => {
  cleanup();
  client.clear();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});
const show = () =>
  render(
    <QueryClientProvider client={client}>
      <RestaurantEvents onOpenOrder={onOpenOrder} />
    </QueryClientProvider>,
  );
async function openEvent(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: /Navidad/ }));
  await screen.findByText("Familia Prueba");
  await user.click(
    screen.getByRole("button", { name: "Ver detalle de Familia Prueba" }),
  );
}
it("shows the event date, accumulated advances and the remaining menu balance", async () => {
  const user = userEvent.setup();
  show();
  await openEvent(user);
  expect(screen.getByText("Sin mesa asignada")).toBeInTheDocument();
  expect(screen.getAllByText(/400,00/).length).toBeGreaterThan(0);
  await user.click(screen.getByText("Ver 2 anticipos y comprobantes"));
  expect(screen.getByText("ER-1")).toBeInTheDocument();
  // The event and other payments may share this calendar date. Verify the
  // first receipt's Argentina date without depending on today's date.
  const firstAdvance = screen.getByText("ER-1").closest("li")!;
  expect(within(firstAdvance).getByText(/30\/11\/2026/)).toBeInTheDocument();
  expect(screen.getByText("ER-2")).toBeInTheDocument();
  expect(requests).toHaveLength(0);
});
it("creates a reservation without assigning a physical table", async () => {
  const user = userEvent.setup();
  show();
  await openEvent(user);
  await user.click(screen.getByRole("button", { name: "Nueva reserva" }));
  const dialog = screen.getByRole("dialog");
  await user.type(within(dialog).getByLabelText("Titular"), "Cliente nuevo");
  await user.type(within(dialog).getByLabelText("Teléfono"), "123456");
  await user.click(
    within(dialog).getByRole("button", { name: "Crear reserva" }),
  );
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0].body).toMatchObject({
    guestName: "Cliente nuevo",
    adults: 2,
    children: 0,
  });
  expect(requests[0].body).not.toHaveProperty("tableId");
});
it("saves several tables in one assignment without touching any payment", async () => {
  const user = userEvent.setup();
  show();
  await openEvent(user);
  await user.click(screen.getByRole("button", { name: "Asignar mesas" }));
  const dialog = screen.getByRole("dialog");
  for (const checkbox of within(dialog).getAllByRole("checkbox")) {
    await user.click(checkbox);
    expect(checkbox).toBeChecked();
  }
  await user.click(
    within(dialog).getByRole("button", { name: "Guardar mesas" }),
  );
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0]).toMatchObject({
    url: "/api/restaurant/events/bookings/booking/tables",
    body: { tableIds: ["one", "two"] },
  });
});
it("retains an ambiguous collection attempt across a reload and retries the original operation", async () => {
  const user = userEvent.setup();
  const view = show();
  await openEvent(user);
  await user.click(screen.getByRole("button", { name: "Agregar anticipo" }));
  await user.type(screen.getByLabelText("Importe del anticipo"), "50");
  failWrite = true;
  await user.click(screen.getByRole("button", { name: "Registrar anticipo" }));
  await waitFor(() => expect(requests).toHaveLength(1));
  const first = requests[0].body.operationId;
  await waitFor(() =>
    expect(
      sessionStorage.getItem("restaurant-event-pending:synthetic-user"),
    ).not.toBeNull(),
  );
  view.unmount();
  client.clear();
  show();
  failWrite = false;
  await user.click(
    await screen.findByRole("button", { name: "Verificar intento pendiente" }),
  );
  await waitFor(() => expect(requests).toHaveLength(2));
  expect(requests[1].body.operationId).toBe(first);
  expect(requests[1].body.amount).toBe("50");
  await waitFor(() =>
    expect(
      sessionStorage.getItem("restaurant-event-pending:synthetic-user"),
    ).toBeNull(),
  );
});

it("moves cancelled reservations below the active cards and preserves their advance and document history", async () => {
  currentBookings = [
    booking,
    {
      ...booking,
      reservation_id: "cancelled",
      guestName: "Familia Cancelada",
      status: "cancelled",
      notes: "Canceló por cambio de fecha",
    },
  ];
  const user = userEvent.setup();
  show();
  await openEvent(user);
  expect(screen.queryByText("Familia Cancelada")).not.toBeInTheDocument();
  const toggle = screen.getByRole("button", {
    name: "Reservas canceladas (1)",
  });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  await user.click(toggle);
  const cancelled = screen.getByText("Familia Cancelada").closest("li")!;
  expect(cancelled.closest("article")).toBeNull();
  expect(cancelled).toHaveTextContent("Anticipos conservados");
  expect(cancelled).toHaveTextContent("Canceló por cambio de fecha");
  await user.click(
    within(cancelled).getByText("Ver 2 anticipos y comprobantes"),
  );
  expect(
    within(cancelled).getAllByRole("link", { name: "Comprobante" }),
  ).toHaveLength(2);
  expect(
    within(cancelled).queryByRole("button", { name: "Iniciar servicio" }),
  ).not.toBeInTheDocument();
  expect(requests).toHaveLength(0);
  await user.click(toggle);
  expect(screen.queryByText("Familia Cancelada")).not.toBeInTheDocument();
});

it("keeps pending advance documents recoverable on cancelled reservations without collecting again", async () => {
  currentBookings = [
    {
      ...booking,
      status: "cancelled",
      payments: [
        { ...booking.payments[0], documentStatus: "pending", invoiceId: null },
      ],
    },
  ];
  const user = userEvent.setup();
  show();
  await user.click(await screen.findByRole("button", { name: /Navidad/ }));
  await screen.findByRole("button", { name: "Reservas canceladas (1)" });
  await user.click(
    screen.getByRole("button", { name: "Reservas canceladas (1)" }),
  );
  await user.click(screen.getByText("Ver 1 anticipos y comprobantes"));
  await user.click(
    screen.getByRole("button", { name: "Completar comprobante" }),
  );
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0]).toEqual({
    url: "/api/restaurant/events/advances/a/document",
    body: {},
  });
  expect(
    screen.queryByRole("button", { name: "Agregar anticipo" }),
  ).not.toBeInTheDocument();
});

it("keeps cancelled reservations accessible when there are no active bookings", async () => {
  currentBookings = [{ ...booking, status: "cancelled" }];
  currentEvent.persons = 0;
  currentEvent.bookingCount = 0;
  const user = userEvent.setup();
  show();
  await user.click(await screen.findByRole("button", { name: /Navidad/ }));
  expect(
    await screen.findByText(/Este evento no tiene reservas activas/),
  ).toBeInTheDocument();
  await user.click(
    screen.getByRole("button", { name: "Reservas canceladas (1)" }),
  );
  expect(screen.getByText("Familia Prueba")).toBeInTheDocument();
});

it("searches dishes inside the selector without case or accent sensitivity and keeps their catalog identity and portion", async () => {
  const user = userEvent.setup();
  show();
  await openEvent(user);
  await user.click(screen.getByRole("button", { name: "Editar evento" }));
  await user.click(screen.getByRole("combobox", { name: "Producto" }));
  await user.type(screen.getByLabelText("Buscar plato o bebida"), "LIMON");
  expect(
    screen.getByRole("option", { name: "Pollo al limón" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("option", { name: "Menú de prueba" }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("option", { name: "Pollo al limón" }));
  await user.click(screen.getByRole("button", { name: "Agregar al menú" }));
  expect(
    screen.getByText(/Pollo al limón · 1 por persona/),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Guardar evento" }));
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0].body.menu).toEqual([
    { menuItemId: "product", audience: "all", quantity: 1 },
    { menuItemId: "chicken", audience: "all", quantity: 1 },
  ]);
});

it("keeps unavailable dishes out of search and supports keyboard selection and an empty result", async () => {
  const user = userEvent.setup();
  show();
  await openEvent(user);
  await user.click(screen.getByRole("button", { name: "Editar evento" }));
  await user.click(screen.getByRole("combobox", { name: "Producto" }));
  const search = screen.getByLabelText("Buscar plato o bebida");
  await user.type(search, "pollo");
  expect(screen.getAllByRole("option")).toHaveLength(1);
  await user.clear(search);
  await user.type(search, "inexistente");
  expect(
    await screen.findByText("No hay platos o bebidas que coincidan."),
  ).toBeInTheDocument();
  await user.clear(search);
  await user.type(search, "pollo");
  await user.keyboard("{ArrowDown}{Enter}");
  expect(screen.getByRole("combobox", { name: "Producto" })).toHaveTextContent(
    "Pollo al limón",
  );
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(requests).toHaveLength(0);
});

it("saves an event-specific capacity above the salon reference and warns before reducing it below confirmed guests", async () => {
  const user = userEvent.setup();
  show();
  await openEvent(user);
  await user.click(screen.getByRole("button", { name: "Editar evento" }));
  const input = screen.getByLabelText("Cupo de personas");
  await user.clear(input);
  await user.type(input, "5");
  expect(screen.getByRole("alert")).toHaveTextContent(
    "6 comensales confirmados",
  );
  expect(screen.getByRole("button", { name: "Guardar evento" })).toBeDisabled();
  expect(requests).toHaveLength(0);
  await user.clear(input);
  await user.type(input, "80");
  await user.click(screen.getByRole("button", { name: "Guardar evento" }));
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0]).toMatchObject({
    url: "/api/restaurant/events/event",
    body: { capacity: 80, areaId: "area", adultPrice: "100", childPrice: "50" },
  });
});

it("edits an existing booking with frozen prices and its original version without creating another reservation", async () => {
  const user = userEvent.setup();
  currentEvent.adult_price = "999";
  currentEvent.child_price = "600";
  show();
  await openEvent(user);
  await user.click(screen.getByRole("button", { name: "Editar reserva" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByLabelText("Titular")).toHaveValue(
    "Familia Prueba",
  );
  expect(within(dialog).getByText(/Total contratado:/)).toHaveTextContent(
    "550",
  );
  const name = within(dialog).getByLabelText("Titular"),
    adults = within(dialog).getByLabelText("Adultos");
  await user.clear(name);
  await user.type(name, "Nombre corregido");
  await user.clear(adults);
  await user.type(adults, "3");
  await user.type(within(dialog).getByLabelText("Email"), "nuevo@example.com");
  await user.type(
    within(dialog).getByLabelText("Observaciones / necesidades alimentarias"),
    "Sin gluten",
  );
  expect(within(dialog).getByText(/Total contratado:/)).toHaveTextContent(
    "350",
  );
  await user.click(
    within(dialog).getByRole("button", { name: "Guardar cambios" }),
  );
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0]).toMatchObject({
    url: "/api/restaurant/events/bookings/booking",
    body: {
      guestName: "Nombre corregido",
      guestEmail: "nuevo@example.com",
      guestPhone: "123456",
      adults: 3,
      children: 1,
      notes: "Sin gluten",
      expectedVersion: booking.editVersion,
    },
  });
  expect(requests[0].body).not.toHaveProperty("adultPrice");
  expect(requests[0].body).not.toHaveProperty("amount");
});
it("refreshes the booking before editing so a cached card cannot overwrite another correction", async () => {
  const user = userEvent.setup();
  show();
  await openEvent(user);
  currentBookings = [
    {
      ...booking,
      guestName: "Nombre actualizado",
      adults: 3,
      children: 0,
      contracted_total: "300",
      editVersion: "b".repeat(64),
    },
  ];
  await user.click(screen.getByRole("button", { name: "Editar reserva" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByLabelText("Titular")).toHaveValue(
    "Nombre actualizado",
  );
  expect(within(dialog).getByLabelText("Adultos")).toHaveValue(3);
  await user.click(
    within(dialog).getByRole("button", { name: "Guardar cambios" }),
  );
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0].body.expectedVersion).toBe("b".repeat(64));
});
it("shows excess advances after reducing diners without changing or refunding the original collection", async () => {
  const user = userEvent.setup();
  show();
  await openEvent(user);
  await user.click(screen.getByRole("button", { name: "Editar reserva" }));
  const dialog = await screen.findByRole("dialog");
  for (const [label, value] of [
    ["Adultos", "1"],
    ["Niños", "0"],
  ]) {
    const input = within(dialog).getByLabelText(label);
    await user.clear(input);
    await user.type(input, value);
  }
  expect(within(dialog).getByRole("status")).toHaveTextContent("saldo a favor");
  expect(within(dialog).getByRole("status")).toHaveTextContent("50,00");
  expect(within(dialog).getByRole("status")).toHaveTextContent(
    "no genera una devolución",
  );
  await user.click(
    within(dialog).getByRole("button", { name: "Guardar cambios" }),
  );
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0].body).toMatchObject({ adults: 1, children: 0 });
  expect(requests[0].body).not.toHaveProperty("payments");
});
it("keeps assigned tables and warns when additional diners require more seats", async () => {
  currentBookings = [
    {
      ...booking,
      adults: 3,
      children: 0,
      contracted_total: "300",
      tables: [{ id: "one", number: "1", capacity: 4 }],
    },
  ];
  const user = userEvent.setup();
  show();
  await openEvent(user);
  await user.click(screen.getByRole("button", { name: "Editar reserva" }));
  const dialog = await screen.findByRole("dialog"),
    input = within(dialog).getByLabelText("Adultos");
  await user.clear(input);
  await user.type(input, "5");
  expect(within(dialog).getByRole("status")).toHaveTextContent(
    "lugar para 4 personas",
  );
  await user.click(
    within(dialog).getByRole("button", { name: "Guardar cambios" }),
  );
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0].body).not.toHaveProperty("tableIds");
});
it("corrects cancelled booking data while keeping diner counts locked and the reservation cancelled", async () => {
  currentBookings = [{ ...booking, status: "cancelled" }];
  const user = userEvent.setup();
  show();
  await user.click(await screen.findByRole("button", { name: /Navidad/ }));
  await user.click(
    await screen.findByRole("button", { name: "Reservas canceladas (1)" }),
  );
  await user.click(screen.getByRole("button", { name: "Corregir datos" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByLabelText("Adultos")).toBeDisabled();
  expect(within(dialog).getByLabelText("Niños")).toBeDisabled();
  expect(within(dialog).getByRole("status")).toHaveTextContent(
    "conserva su estado",
  );
  const phone = within(dialog).getByLabelText("Teléfono");
  await user.clear(phone);
  await user.type(phone, "987654");
  await user.click(
    within(dialog).getByRole("button", { name: "Guardar cambios" }),
  );
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0].body).toMatchObject({
    guestPhone: "987654",
    adults: 5,
    children: 1,
  });
  expect(requests[0].body).not.toHaveProperty("status");
});
it("corrects contact data after service started without editing its diners or opening another service", async () => {
  currentBookings = [
    { ...booking, status: "check_in", orderId: "existing-service" },
  ];
  const user = userEvent.setup();
  show();
  await openEvent(user);
  await user.click(screen.getByRole("button", { name: "Corregir datos" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByLabelText("Adultos")).toBeDisabled();
  await user.type(
    within(dialog).getByLabelText("Observaciones / necesidades alimentarias"),
    "Contacto actualizado",
  );
  await user.click(
    within(dialog).getByRole("button", { name: "Guardar cambios" }),
  );
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(onOpenOrder).not.toHaveBeenCalled();
  expect(requests[0].body.adults).toBe(5);
});
it("recovers an ambiguous edit using the same operation and frozen payload after reopening the page", async () => {
  const user = userEvent.setup(),
    view = show();
  await openEvent(user);
  await user.click(screen.getByRole("button", { name: "Editar reserva" }));
  const dialog = await screen.findByRole("dialog"),
    adults = within(dialog).getByLabelText("Adultos");
  await user.clear(adults);
  await user.type(adults, "3");
  failWrite = true;
  await user.click(
    within(dialog).getByRole("button", { name: "Guardar cambios" }),
  );
  await waitFor(() => expect(requests).toHaveLength(1));
  const first = requests[0];
  await waitFor(() =>
    expect(
      sessionStorage.getItem("restaurant-event-pending:synthetic-user"),
    ).not.toBeNull(),
  );
  view.unmount();
  client.clear();
  failWrite = false;
  show();
  await user.click(
    await screen.findByRole("button", { name: "Verificar intento pendiente" }),
  );
  await waitFor(() => expect(requests).toHaveLength(2));
  expect(requests[1]).toEqual(first);
});

it("waits for the current booking and keeps the old form closed if that read fails", async () => {
  const user = userEvent.setup();
  show();
  await openEvent(user);
  let resolve!: (r: Response) => void;
  delayedDetail = new Promise<Response>((r) => {
    resolve = r;
  });
  await user.click(screen.getByRole("button", { name: "Editar reserva" }));
  expect(
    await screen.findByText("Actualizando datos de la reserva…"),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Eventos" })).toBeDisabled();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  resolve(
    new Response(JSON.stringify({ error: "No se pudo leer la reserva" }), {
      status: 503,
      headers: { "content-type": "application/json" },
    }),
  );
  await waitFor(() =>
    expect(notices).toHaveBeenCalledWith(
      expect.objectContaining({ title: "No se pudo abrir la reserva" }),
    ),
  );
  expect(screen.getByRole("button", { name: "Eventos" })).toBeEnabled();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(requests).toHaveLength(0);
});

it("abre con tarjetas compactas y permite desplegar una sola reserva con teclado sin registrar operaciones", async () => {
  currentBookings = [
    booking,
    {
      ...booking,
      reservation_id: "second",
      guestName: "Segunda familia",
      adults: 2,
      children: 0,
    },
  ];
  show();
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: /Navidad/ }));
  const first = await screen.findByRole("article", { name: "Familia Prueba" });
  const second = screen.getByRole("article", { name: "Segunda familia" });
  expect(within(first).getByText("6 comensales")).toBeInTheDocument();
  const summary = within(first).getByLabelText("Resumen de la reserva");
  expect(summary).toHaveTextContent(
    /Total.*550,00.*Pagado.*150,00.*Saldo.*400,00/,
  );
  expect(
    within(first).queryByRole("button", { name: "Editar reserva" }),
  ).not.toBeInTheDocument();
  const toggle = within(first).getByRole("button", {
    name: "Ver detalle de Familia Prueba",
  });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(
    document.getElementById(toggle.getAttribute("aria-controls")!),
  ).not.toBeVisible();
  toggle.focus();
  await user.keyboard("{Enter}");
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(
    within(first).getByRole("button", { name: "Editar reserva" }),
  ).toBeVisible();
  expect(
    within(first).getByRole("button", { name: "Agregar anticipo" }),
  ).toBeVisible();
  await user.click(
    within(second).getByRole("button", {
      name: "Ver detalle de Segunda familia",
    }),
  );
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(
    within(first).queryByRole("button", { name: "Asignar mesas" }),
  ).not.toBeInTheDocument();
  const secondToggle = within(second).getByRole("button", {
    name: "Ocultar detalle de Segunda familia",
  });
  expect(secondToggle).toHaveAttribute("aria-expanded", "true");
  await user.click(secondToggle);
  expect(secondToggle).toHaveAttribute("aria-expanded", "false");
  expect(requests).toHaveLength(0);
});

it.each([
  {
    name: "servicio abierto con extras",
    fields: {
      orderId: "service",
      orderStatus: "open",
      orderTotal: "750",
      serviceTotal: "550",
    },
    total: "750,00",
    paid: "150,00",
    balance: "600,00",
    label: "Saldo",
  },
  {
    name: "servicio cerrado con anticipos aplicados",
    fields: {
      status: "completed",
      orderId: "service",
      orderStatus: "closed",
      orderTotal: "600",
      serviceTotal: "750",
      advanceApplied: "150",
    },
    total: "750,00",
    paid: "750,00",
    balance: "0,00",
    label: "Saldo",
  },
  {
    name: "saldo a favor después de reducir comensales",
    fields: { contracted_total: "100", adults: 1, children: 0 },
    total: "100,00",
    paid: "150,00",
    balance: "50,00",
    label: "A favor",
  },
])(
  "muestra importes correctos en la tarjeta: $name",
  async ({ fields, total, paid, balance, label }) => {
    currentBookings = [{ ...booking, ...fields }];
    show();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Navidad/ }));
    const card = await screen.findByRole("article", { name: "Familia Prueba" });
    const summary = within(card).getByLabelText("Resumen de la reserva");
    const amount = (text: string) =>
      within(summary).getByText(text, { exact: true }).parentElement!;
    expect(amount("Total")).toHaveTextContent(total);
    expect(amount("Pagado")).toHaveTextContent(paid);
    expect(amount(label)).toHaveTextContent(balance);
    expect(requests).toHaveLength(0);
  },
);

it("avisa de comprobantes pendientes en la tarjeta cerrada y permite recuperarlos desde el detalle", async () => {
  currentBookings = [
    {
      ...booking,
      payments: [
        { ...booking.payments[0], documentStatus: "pending", invoiceId: null },
      ],
    },
  ];
  show();
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: /Navidad/ }));
  expect(await screen.findByText("Comprobante pendiente")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Completar comprobante" }),
  ).not.toBeInTheDocument();
  await user.click(
    screen.getByRole("button", { name: "Ver detalle de Familia Prueba" }),
  );
  await user.click(screen.getByText("Ver 1 anticipos y comprobantes"));
  await user.click(
    screen.getByRole("button", { name: "Completar comprobante" }),
  );
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests[0]).toEqual({
    url: "/api/restaurant/events/advances/a/document",
    body: {},
  });
});
