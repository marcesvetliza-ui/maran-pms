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
import { afterEach, expect, it, vi } from "vitest";
import { ReceptionHandover } from "./reception-handover";
vi.mock("@/App", () => ({ useAuth: () => ({ user: { id: "u2" } }) }));
const original = {
  kind: "stay_note",
  id: "n1",
  title: "Preparar desayuno especial",
  description: "Pedido sintético",
  priority: "normal",
  areas: ["restaurant"],
  reservationId: "r1",
  reservationCode: "RES-TEST",
  guestName: "Ejemplo Pat",
  roomNumber: "801",
  stayStatus: "checked_in",
  arrival: "2026-12-03",
  isResolved: false,
  sourceStatus: "pending",
  resolvedBy: null,
  resolvedAt: null,
  createdAt: "2026-12-03T15:00:00Z",
  relevant: true,
  sourceFingerprint: "a".repeat(64),
  followup: { ownerId: null, ownerName: null, dueOn: null, version: 0 },
};
const savedPass = {
  id: "p1",
  requestId: "f46b55a4-17ca-46fe-88f9-138b401c15b8",
  title: "Noche a mañana",
  message: "Queda una tarea",
  recipientId: "u2",
  recipientName: "Operador dos",
  createdBy: "u1",
  createdByName: "Operador uno",
  createdAt: "2026-12-03T15:00:00Z",
  itemCount: 1,
  receipts: [] as any[],
};
function setup(withPass = false) {
  const state: any = {
    item: structuredClone(original),
    passes: withPass ? [structuredClone(savedPass)] : [],
    detail: {
      ...structuredClone(savedPass),
      items: [structuredClone(original)],
      current: [structuredClone(original)],
    },
  };
  const writes: any[] = [];
  let custom:
    | ((path: string, init: any) => Promise<Response> | Response | undefined)
    | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: any) => {
      const path = url.replace("/api/hospitality/handover", "").split("?")[0];
      if (init?.method && init.method !== "GET") {
        writes.push({ path, body: JSON.parse(init.body) });
        const response = await custom?.(path, init);
        if (response) return response;
        return Response.json({ message: "Fallo sintético" }, { status: 503 });
      }
      if (path === "/users")
        return Response.json([
          { id: "u1", name: "Operador uno" },
          { id: "u2", name: "Operador dos" },
        ]);
      if (path === "/board")
        return Response.json({
          page: 1,
          pageSize: 50,
          total: 1,
          overdue: 0,
          items: [state.item],
        });
      if (path === "/passes")
        return Response.json({
          page: 1,
          pageSize: 20,
          total: state.passes.length,
          passes: state.passes,
        });
      if (path.startsWith("/passes/")) return Response.json(state.detail);
      if (path.startsWith("/items/"))
        return Response.json({ item: state.item, events: [] });
      return Response.json([]);
    }),
  );
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ReceptionHandover onStayNotes={() => {}} />
    </QueryClientProvider>,
  );
  return {
    state,
    writes,
    handle: (fn: typeof custom) => {
      custom = fn;
    },
  };
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it("leer no recibe ni resuelve, y la constancia explícita no modifica el estado del pedido", async () => {
  const t = setup(true);
  await userEvent.click(
    await screen.findByRole("button", { name: /Noche a mañana/ }),
  );
  expect(
    await screen.findByText("Todavía no fue recibido."),
  ).toBeInTheDocument();
  expect(t.writes).toHaveLength(0);
  t.handle((path) => {
    if (path.endsWith("/receive")) {
      t.state.detail.receipts = [
        {
          id: "u2",
          name: "Operador dos",
          at: "2026-12-03T16:00:00Z",
          message: "Recibido",
        },
      ];
      return new Response(null, { status: 204 });
    }
  });
  fireEvent.submit(
    screen
      .getByRole("button", { name: "Dejar constancia de recepción" })
      .closest("form")!,
  );
  await screen.findByText("Ya dejaste tu constancia de recepción.");
  expect(t.writes).toHaveLength(1);
  expect(t.writes[0].path).toBe("/passes/p1/receive");
  expect(t.state.item.isResolved).toBe(false);
});
it("conserva el mensaje y la referencia del pase si se pierde una respuesta", async () => {
  const t = setup();
  await userEvent.click(
    await screen.findByLabelText("Incluir Preparar desayuno especial"),
  );
  await userEvent.type(
    screen.getByLabelText("Mensaje para el próximo turno"),
    "Confirmar desayuno a primera hora",
  );
  const form = screen.getByRole("form", { name: "Preparar pase" });
  fireEvent.submit(form);
  await screen.findByRole("alert");
  expect(screen.getByLabelText("Mensaje para el próximo turno")).toHaveValue(
    "Confirmar desayuno a primera hora",
  );
  expect(
    screen.getByLabelText("Incluir Preparar desayuno especial"),
  ).toBeDisabled();
  fireEvent.submit(form);
  await waitFor(() => expect(t.writes).toHaveLength(2));
  expect(t.writes[1].body).toEqual(t.writes[0].body);
  expect(t.writes.every((w) => w.path === "/passes")).toBe(true);
});
it("conserva el borrador de seguimiento y muestra la versión concurrente antes de permitir usarla", async () => {
  const t = setup();
  await userEvent.click(
    await screen.findByRole("button", { name: "Ver / gestionar" }),
  );
  const select = await screen.findByLabelText("Responsable del seguimiento");
  await userEvent.selectOptions(select, "u1");
  t.handle((path) => {
    if (path.endsWith("/followup")) {
      t.state.item.followup = {
        ownerId: "u2",
        ownerName: "Operador dos",
        dueOn: "2026-12-04",
        version: 2,
      };
      return Response.json(
        { message: "Otra persona actualizó el seguimiento" },
        { status: 409 },
      );
    }
  });
  fireEvent.submit(
    screen
      .getByRole("button", { name: "Guardar seguimiento" })
      .closest("form")!,
  );
  await screen.findByRole("alert");
  expect(screen.getByLabelText("Responsable del seguimiento")).toHaveValue(
    "u1",
  );
  expect(
    screen.getByRole("button", { name: "Guardar seguimiento" }),
  ).toBeDisabled();
  expect(await screen.findByText(/Actual: Operador dos/)).toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", {
      name: "Usar versión actual conservando mi borrador",
    }),
  );
  t.handle((path) => {
    if (path.endsWith("/followup")) {
      t.state.item.followup = {
        ownerId: "u1",
        ownerName: "Operador uno",
        dueOn: null,
        version: 3,
      };
      return Response.json(t.state.item);
    }
  });
  fireEvent.submit(
    screen
      .getByRole("button", { name: "Guardar seguimiento" })
      .closest("form")!,
  );
  await waitFor(() => expect(t.writes).toHaveLength(2));
  expect(t.writes[1].body).toMatchObject({ ownerId: "u1", expectedVersion: 2 });
});
it("un pendiente general fallido conserva el título y reintenta sin generar otra referencia", async () => {
  const t = setup();
  await userEvent.click(
    screen.getByRole("button", { name: "Nuevo pendiente general" }),
  );
  const form = screen.getByRole("form", { name: "Crear pendiente general" });
  await userEvent.type(
    within(form).getByLabelText("Título"),
    "Revisar llaves de emergencia",
  );
  fireEvent.submit(form);
  await screen.findByRole("alert");
  expect(within(form).getByLabelText("Título")).toHaveValue(
    "Revisar llaves de emergencia",
  );
  fireEvent.submit(form);
  await waitFor(() => expect(t.writes).toHaveLength(2));
  expect(t.writes[1]).toEqual(t.writes[0]);
  expect(t.writes[0].path).toBe("/general");
});
it("recupera del historial un pase ya guardado cuando no llega su respuesta", async () => {
  const t = setup();
  t.handle((path, init) => {
    if (path === "/passes") {
      const body = JSON.parse(init.body);
      t.state.passes = [
        { ...structuredClone(savedPass), requestId: body.requestId },
      ];
      return Response.json({ message: "Respuesta perdida" }, { status: 503 });
    }
  });
  fireEvent.submit(screen.getByRole("form", { name: "Preparar pase" }));
  await screen.findByText(
    "Pase guardado. Podés consultar su recepción en el historial.",
  );
  expect(t.writes).toHaveLength(1);
  expect(
    await screen.findByText("Todavía no fue recibido."),
  ).toBeInTheDocument();
});
