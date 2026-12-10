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
import { BoardWorkspace } from "./board-items";
import { boardBucket, type BoardItem } from "@shared/boardItems";
vi.mock("@/App", () => ({
  useAuth: () => ({
    user: { id: "board-user", role: "admin" },
    hasPermission: () => true,
  }),
}));
const today = "2026-12-10";
const item = (
  id: string,
  text: string,
  extra: Partial<BoardItem> = {},
): BoardItem => ({
  id,
  area: "reception",
  text,
  note: "",
  dateMode: "none",
  startsOn: null,
  endsOn: null,
  version: 1,
  isCompleted: false,
  completedBy: null,
  completedAt: null,
  createdBy: "board-user",
  createdByName: "Recepción",
  createdAt: "2026-12-10T12:00:00Z",
  updatedByName: "Recepción",
  updatedAt: "2026-12-10T12:00:00Z",
  legacySourceId: null,
  canEdit: true,
  canComplete: true,
  ...extra,
});
const clients: QueryClient[] = [];
function mount(initial: BoardItem[] = [], reader = false) {
  let items = structuredClone(initial),
    custom:
      ((path: string, init: any) => Promise<Response | undefined>) | undefined;
  const writes: any[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: any) => {
      const path = url.replace("/api/internal-news/board-items", "");
      if (init.method !== "GET")
        writes.push({ path, method: init.method, body: JSON.parse(init.body) });
      const overridden = await custom?.(path, init);
      if (overridden) return overridden;
      if (init.method === "GET") {
        if (path.includes("/operations/")) return Response.json({ id: null });
        if (path.includes("/history?"))
          return Response.json({
            items: items.filter((i) => boardBucket(i, today) === "history"),
            total: items.filter((i) => boardBucket(i, today) === "history")
              .length,
            page: 1,
            maxPages: 1,
          });
        if (path)
          return Response.json({
            item: items.find((i) => path.endsWith(i.id)),
          });
        return Response.json(
          items.filter((i) => boardBucket(i, today) !== "history"),
        );
      }
      const body = JSON.parse(init.body),
        old = items.find((i) => path.includes(i.id));
      if (old) {
        if (path.endsWith("/action")) {
          old.isCompleted = body.action === "complete";
          old.completedBy = "Recepción";
          old.completedAt = "2026-12-10T12:30:00Z";
        } else Object.assign(old, body);
        old.version++;
      } else items.push(item("created", body.text, body));
      return Response.json({ id: old?.id ?? "created" });
    }),
  );
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(qc);
  const config = {
    areas: ["reception" as const],
    today,
    canOperate: !reader,
    canLinkReservation: false,
  };
  const view = (visible = true) => (
    <QueryClientProvider client={qc}>
      <BoardWorkspace config={config} selectedArea="" visible={visible} />
    </QueryClientProvider>
  );
  const rendered = render(view());
  return {
    writes,
    onRequest: (fn: typeof custom) => (custom = fn),
    items: () => items,
    hide: () => rendered.rerender(view(false)),
    show: () => rendered.rerender(view()),
  };
}
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((c) => c.clear());
  vi.unstubAllGlobals();
});
it("edita solo un punto con su nota y rango; conserva el otro", async () => {
  const x = mount([
      item("one", "Preparar salón"),
      item("two", "Revisar llaves", {
        dateMode: "day",
        startsOn: today,
        endsOn: today,
      }),
    ]),
    user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", {
      name: "Editar indicación: Preparar salón",
    }),
  );
  await user.clear(screen.getByLabelText("Indicación"));
  await user.type(screen.getByLabelText("Indicación"), "Preparar salón grande");
  await user.type(
    screen.getByLabelText("Nota (opcional)"),
    "Usar manteles blancos",
  );
  await user.selectOptions(
    screen.getByLabelText("Vigencia de esta indicación"),
    "range",
  );
  fireEvent.change(screen.getByLabelText("Desde"), {
    target: { value: "2026-12-11" },
  });
  fireEvent.change(screen.getByLabelText("Hasta"), {
    target: { value: "2026-12-13" },
  });
  fireEvent.submit(
    screen.getByRole("button", { name: "Guardar indicación" }).closest("form")!,
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(x.writes).toHaveLength(1);
  expect(x.writes[0]).toMatchObject({
    path: "/reception/one",
    method: "PUT",
    body: {
      text: "Preparar salón grande",
      note: "Usar manteles blancos",
      dateMode: "range",
      startsOn: "2026-12-11",
      endsOn: "2026-12-13",
      expectedVersion: 1,
    },
  });
  expect(x.items()[1]).toEqual(
    item("two", "Revisar llaves", {
      dateMode: "day",
      startsOn: today,
      endsOn: today,
    }),
  );
});
it("el círculo finaliza una sola indicación y permite reabrirla desde anteriores", async () => {
  const x = mount([
      item("one", "Preparar salón"),
      item("two", "Revisar llaves"),
    ]),
    user = userEvent.setup();
  await user.click(
    await screen.findByRole("checkbox", {
      name: "Finalizar indicación: Preparar salón",
    }),
  );
  await waitFor(() =>
    expect(
      screen.queryByRole("checkbox", {
        name: "Finalizar indicación: Preparar salón",
      }),
    ).not.toBeInTheDocument(),
  );
  expect(screen.getByText("Revisar llaves")).toBeVisible();
  expect(x.items()[1].isCompleted).toBe(false);
  const details = screen
    .getByText("Finalizadas y anteriores")
    .closest("details")!;
  details.open = true;
  fireEvent(details, new Event("toggle"));
  await user.click(
    await screen.findByRole("checkbox", {
      name: "Reabrir indicación: Preparar salón",
    }),
  );
  await screen.findByRole("checkbox", {
    name: "Finalizar indicación: Preparar salón",
  });
  expect(x.writes.map((w) => w.body.action)).toEqual(["complete", "reopen"]);
});
it("una fecha usa el mismo día de inicio y fin y el borrador se retoma al cambiar de vista", async () => {
  const x = mount(),
    user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Agregar indicación" }),
  );
  await user.type(screen.getByLabelText("Indicación"), "Control de salón");
  await user.selectOptions(
    screen.getByLabelText("Vigencia de esta indicación"),
    "day",
  );
  fireEvent.change(screen.getByLabelText("Fecha de la indicación"), {
    target: { value: "2026-12-18" },
  });
  await user.click(screen.getByRole("button", { name: "Dejar para después" }));
  x.hide();
  expect(
    screen.queryByRole("region", { name: "Pizarra del equipo" }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Retomar indicación" }));
  expect(screen.getByLabelText("Indicación")).toHaveValue("Control de salón");
  fireEvent.submit(
    screen.getByRole("button", { name: "Guardar indicación" }).closest("form")!,
  );
  await waitFor(() => expect(x.writes).toHaveLength(1));
  expect(x.writes[0].body).toMatchObject({
    dateMode: "day",
    startsOn: "2026-12-18",
    endsOn: "2026-12-18",
  });
});
it("un conflicto conserva el borrador y exige una nueva base de versión para reintentar", async () => {
  const x = mount([item("one", "Texto anterior")]),
    user = userEvent.setup();
  let count = 0;
  x.onRequest(async (path, init) => {
    if (path === "/reception/one" && init.method === "PUT" && ++count === 1)
      return Response.json(
        { message: "Cambió en otra computadora" },
        { status: 409 },
      );
    if (path === "/reception/one" && init.method === "GET")
      return Response.json({
        item: item("one", "Cambio de otra persona", { version: 2 }),
      });
  });
  await user.click(
    await screen.findByRole("button", {
      name: "Editar indicación: Texto anterior",
    }),
  );
  await user.clear(screen.getByLabelText("Indicación"));
  await user.type(screen.getByLabelText("Indicación"), "Mi corrección");
  fireEvent.submit(
    screen.getByRole("button", { name: "Guardar indicación" }).closest("form")!,
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Cambió en otra computadora",
  );
  expect(screen.getByLabelText("Indicación")).toHaveValue("Mi corrección");
  await user.click(
    screen.getByRole("button", {
      name: "Ver versión actual sin perder mi borrador",
    }),
  );
  await screen.findByText("Cambio de otra persona");
  await user.click(
    screen.getByRole("button", {
      name: "Usar esta versión como base de mi borrador",
    }),
  );
  fireEvent.submit(
    screen.getByRole("button", { name: "Guardar indicación" }).closest("form")!,
  );
  await waitFor(() => expect(x.writes).toHaveLength(2));
  expect(x.writes[1].body).toMatchObject({
    expectedVersion: 2,
    text: "Mi corrección",
  });
});
it("un corte de conexión reintenta exactamente el mismo envío sin crear dos puntos", async () => {
  const x = mount(),
    user = userEvent.setup();
  let attempts = 0;
  x.onRequest(async (_path, init) => {
    if (init.method === "POST" && ++attempts === 1)
      throw Error("Conexión interrumpida");
    return undefined;
  });
  await user.click(
    await screen.findByRole("button", { name: "Agregar indicación" }),
  );
  await user.type(screen.getByLabelText("Indicación"), "Aviso único");
  fireEvent.submit(
    screen.getByRole("button", { name: "Guardar indicación" }).closest("form")!,
  );
  await screen.findByRole("alert");
  expect(screen.getByLabelText("Indicación")).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Dejar para después" }));
  await user.click(screen.getByRole("button", { name: "Retomar indicación" }));
  fireEvent.submit(
    screen
      .getByRole("button", { name: "Reintentar el mismo envío" })
      .closest("form")!,
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(x.writes[1]).toEqual(x.writes[0]);
  expect(x.items()).toHaveLength(1);
});
it("solo lectura no ofrece edición ni finalización", async () => {
  const x = mount(
    [
      item("one", "Indicación de lectura", {
        canEdit: false,
        canComplete: false,
      }),
    ],
    true,
  );
  expect(
    await screen.findByRole("checkbox", {
      name: "Finalizar indicación: Indicación de lectura",
    }),
  ).toBeDisabled();
  expect(
    screen.queryByRole("button", { name: /Agregar/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /Editar indicación/ }),
  ).not.toBeInTheDocument();
  expect(x.writes).toEqual([]);
});
