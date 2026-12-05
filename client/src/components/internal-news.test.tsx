import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, it, expect, vi } from "vitest";
import { InternalNews, ReservationInternalNews } from "./internal-news";
const auth = vi.hoisted(() => ({ hasPermission: (_key: string) => true }));
vi.mock("@/App", () => ({
  useAuth: () => ({
    user: { id: "news-test" },
    hasPermission: auth.hasPermission,
  }),
}));
vi.mock("@/lib/date-utils", () => ({ getArgentinaToday: () => "2026-12-04" }));
const original: any = {
  kind: "general",
  id: "one",
  text: "Preparar llegada temprana",
  type: "task",
  areas: ["reception"],
  startsOn: "2026-12-03",
  endsOn: "2026-12-03",
  dateMode: "fixed",
  reservationId: null,
  roomId: null,
  roomNumber: null,
  reservationCode: null,
  guestName: null,
  stayStatus: null,
  isResolved: false,
  resolvedBy: null,
  resolvedAt: null,
  withdrawn: false,
  createdBy: "news-test",
  createdByName: "Persona prueba",
  createdAt: "2026-12-03T15:00:00Z",
  fingerprint: "a".repeat(64),
  canEdit: true,
  canComplete: true,
  legacy: false,
};
const clients: QueryClient[] = [];
function mount(
  component = <InternalNews />,
  options: { reader?: boolean; items?: any[] } = {},
) {
  const writes: any[] = [];
  let custom:
    ((path: string, init: any) => Promise<Response | undefined>) | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: any) => {
      const path = url.replace("/api/internal-news", ""),
        pathname = path.split("?")[0];
      if (init?.method && init.method !== "GET") {
        writes.push({ path: pathname, body: JSON.parse(init.body) });
        const r = await custom?.(path, init);
        if (r) return r;
        return Response.json({ id: "created" });
      }
      const r = await custom?.(path, init);
      if (r) return r;
      if (pathname === "/config")
        return Response.json({
          areas: ["reception"],
          today: "2026-12-04",
          canOperate: !options.reader,
          canLinkReservation: true,
        });
      if (pathname === "/boards") return Response.json([]);
      if (pathname === "/rooms")
        return Response.json([{ id: "room1", roomNumber: "901" }]);
      if (pathname === "/items") {
        const items = (options.items ?? [original]).map((i) => ({
          ...i,
          ...(options.reader ? { canEdit: false, canComplete: false } : {}),
        }));
        return Response.json({ items, total: items.length, maxPages: 1 });
      }
      if (pathname === "/items/general/one")
        return Response.json({ item: original, events: [] });
      if (pathname.startsWith("/reservation/"))
        return Response.json([original]);
      if (pathname.startsWith("/requests/")) return Response.json({ id: null });
      return Response.json([]);
    }),
  );
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(qc);
  render(<QueryClientProvider client={qc}>{component}</QueryClientProvider>);
  return {
    writes,
    onRequest: (f: typeof custom) => {
      custom = f;
    },
  };
}
afterEach(() => {
  cleanup();
  for (const c of clients) c.clear();
  clients.length = 0;
  vi.unstubAllGlobals();
});
it("carga simple: hoy y área propia, permite varias áreas, fechas futuras y tarea", async () => {
  const x = mount(),
    user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Nueva novedad" }),
  );
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByLabelText("Recepción")).toBeChecked();
  expect(within(dialog).getByLabelText("Desde")).toHaveValue("2026-12-04");
  await user.type(
    within(dialog).getByLabelText("Qué hay que comunicar"),
    "Llegada anticipada",
  );
  fireEvent.click(within(dialog).getByLabelText("Restaurant"));
  fireEvent.click(within(dialog).getByLabelText(/Hay algo por hacer/));
  fireEvent.change(within(dialog).getByLabelText("Desde"), {
    target: { value: "2026-12-07" },
  });
  fireEvent.submit(
    within(dialog)
      .getByRole("button", { name: "Guardar novedad" })
      .closest("form")!,
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(x.writes[0].body).toMatchObject({
    text: "Llegada anticipada",
    areas: ["reception", "restaurant"],
    startsOn: "2026-12-07",
    endsOn: "2026-12-07",
    type: "task",
  });
  expect(screen.queryByText(/Constancia de recepción/)).not.toBeInTheDocument();
});
it("distingue pendientes anteriores y oculta acciones a un acceso de solo lectura", async () => {
  mount(<InternalNews />, { reader: true });
  expect(await screen.findByText("Pendientes anteriores")).toBeVisible();
  expect(screen.getByText("Preparar llegada temprana")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Nueva novedad" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Hecho" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Editar pizarra" }),
  ).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Historial" }));
  expect(await screen.findByText("Historial de novedades")).toBeVisible();
  expect(screen.getByText("Preparar llegada temprana")).toBeVisible();
});
it("un resultado incierto conserva texto, bloquea cambios y reintenta exactamente la misma solicitud", async () => {
  const x = mount(),
    user = userEvent.setup();
  let first = true;
  x.onRequest(async (path, init) => {
    if (path === "/items" && init.method === "POST" && first) {
      first = false;
      throw Error("Corte de red");
    }
    if (path.startsWith("/requests/")) return Response.json({id:null});
    return undefined;
  });
  await user.click(
    await screen.findByRole("button", { name: "Nueva novedad" }),
  );
  const dialog = screen.getByRole("dialog");
  await user.type(
    within(dialog).getByLabelText("Qué hay que comunicar"),
    "No perder este texto",
  );
  fireEvent.submit(
    within(dialog)
      .getByRole("button", { name: "Guardar novedad" })
      .closest("form")!,
  );
  expect(await within(dialog).findByText(/No pudimos confirmar/)).toBeVisible();
  expect(within(dialog).getByLabelText("Qué hay que comunicar")).toHaveValue(
    "No perder este texto",
  );
  expect(within(dialog).getByLabelText("Qué hay que comunicar")).toBeDisabled();
  await user.click(
    within(dialog).getByRole("button", { name: "Cerrar por ahora" }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  await user.click(
    screen.getByRole("button", { name: "Retomar novedad sin confirmar" }),
  );
  const resumed = screen.getByRole("dialog");
  expect(within(resumed).getByLabelText("Qué hay que comunicar")).toHaveValue(
    "No perder este texto",
  );
  fireEvent.submit(
    within(resumed)
      .getByRole("button", { name: "Reintentar mismo envío" })
      .closest("form")!,
  );
  await waitFor(() => expect(x.writes).toHaveLength(2));
  expect(x.writes[1].body).toEqual(x.writes[0].body);
});
it("consulta de reserva no exige recibos ni resuelve tareas por leer", async () => {
  const x = mount(<ReservationInternalNews reservationId="res1" />);
  expect(
    await screen.findByText(/03\/12\/2026 · Preparar llegada temprana/),
  ).toBeVisible();
  expect(x.writes).toEqual([]);
  expect(
    screen.queryByRole("button", { name: "Hecho" }),
  ).not.toBeInTheDocument();
});
it("la pizarra usa vigencia y conserva el texto tras un conflicto de otra persona", async () => {
  const x = mount(),
    user = userEvent.setup();
  x.onRequest(async (path, init) =>
    path === "/boards/reception" && init.method === "PUT"
      ? Response.json({ message: "La pizarra cambió" }, { status: 409 })
      : undefined,
  );
  await user.click(
    await screen.findByRole("button", { name: "Editar pizarra" }),
  );
  await user.type(
    screen.getByLabelText("Notas de Recepción"),
    "Paquete del día",
  );
  fireEvent.change(screen.getByLabelText("Vigencia"), {
    target: { value: "forever" },
  });
  fireEvent.submit(
    screen.getByRole("button", { name: "Guardar pizarra" }).closest("form")!,
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "La pizarra cambió",
  );
  expect(screen.getByLabelText("Notas de Recepción")).toHaveValue(
    "Paquete del día",
  );
  expect(x.writes[0].body.endsOn).toBeNull();
});
