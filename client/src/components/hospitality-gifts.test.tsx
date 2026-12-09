import React from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, it, expect, vi } from "vitest";
import { HospitalityGifts } from "./hospitality-gifts";
const access = vi.hoisted(() => ({ allowed: true }));
vi.mock("@/App", () => ({
  useAuth: () => ({
    user: {
      id: "synthetic-gift-user",
      username: "Comercial",
      fullName: "Operador de ejemplo",
    },
    hasPermission: () => access.allowed,
  }),
}));
vi.mock("@/lib/date-utils", () => ({ getArgentinaToday: () => "2026-12-05" }));
const gift = {
  id: "00000000-0000-4000-8000-000000000001",
  name: "Bombones de ejemplo",
  location: "Armario de ejemplo",
  inventoryItemId: "i",
  warehouseId: "w",
  warehouseName: "Hospitalidad",
  unit: "unidad",
  stock: "10.000",
  pendingStock: "0.000",
  active: true,
  version: 1,
};
function setup() {
  const state: any = {
    catalog: [structuredClone(gift)],
    plans: [],
    records: [],
    writes: [],
    byRequest: new Map(),
    fail: "",
    sequence: 0,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: any) => {
      const parsed = new URL(url, "https://fixture.invalid"),
        path = parsed.pathname.replace("/api/hospitality/presents", "");
      if (init?.method === "POST") {
        const body = JSON.parse(init.body);
        state.writes.push({ path, body });
        if (path.endsWith("/abandon")) {
          const id = path.split("/")[2],
            result = state.byRequest.get(id) || { id, abandoned: true };
          state.byRequest.set(id, result);
          return Response.json(result);
        }
        const previous = state.byRequest.get(body.requestId);
        if (previous)
          return previous.abandoned
            ? Response.json({ message: "Envío cancelado" }, { status: 409 })
            : Response.json(previous);
        if (state.fail === "conflict") {
          state.fail = "";
          state.plans[0].version++;
          return Response.json(
            { message: "Otra persona modificó esta programación" },
            { status: 409 },
          );
        }
        if (state.fail === "not-saved") {
          state.fail = "";
          throw TypeError("Respuesta incierta");
        }
        let result: any;
        if (path === "/plans") {
          result = {
            id: "plan-" + ++state.sequence,
            giftId: body.present.id || gift.id,
            giftName: body.present.name || gift.name,
            quantity: String(body.quantity),
            deliveredQuantity: "0",
            unit: "unidad",
            date: body.date,
            recipient: body.recipient,
            occasion: body.occasion,
            notes: body.notes,
            guestId: body.guestId,
            link: body.link,
            linkLabel: "",
            version: 1,
            createdByName: "Operador de ejemplo",
            createdAt: "2026-12-05T14:00:00Z",
            cancelledAt: null,
            cancelledByName: null,
            cancelReason: "",
          };
          state.plans.push(result);
        } else if (path.endsWith("/edit")) {
          const p = state.plans.find((p: any) => p.id === path.split("/")[2]);
          result = { ...p, ...body, version: p.version + 1 };
          Object.assign(p, result);
        } else if (path === "/deliveries" || path.endsWith("/confirm")) {
          const p = path.endsWith("/confirm")
            ? state.plans.find((p: any) => p.id === path.split("/")[2])
            : null;
          result = {
            id: "record-" + ++state.sequence,
            kind: "delivery",
            giftId: gift.id,
            giftName: gift.name,
            quantity: String(body.quantity),
            unit: "unidad",
            date: body.date,
            recipient: p?.recipient || body.recipient,
            occasion: p?.occasion || body.occasion,
            notes: p?.notes || body.notes,
            guestId: null,
            link: null,
            linkLabel: "",
            provenance: "",
            totalCost: null,
            reference: "",
            existingStock: false,
            planId: p?.id || null,
            deliveredBy: body.deliveredBy || "Operador de ejemplo",
            createdByName: "Operador de ejemplo",
            createdAt: "2026-12-05T14:00:00Z",
            version: 1,
            voidedAt: null,
            voidReason: "",
            voidedByName: null,
            stockStatus: "completed",
          };
          state.records.push(result);
          state.catalog[0].stock = String(
            Number(state.catalog[0].stock) - body.quantity,
          );
          if (p) {
            p.deliveredQuantity = String(
              Number(p.deliveredQuantity) + body.quantity,
            );
            p.version++;
          }
        } else if (path === "/acquisitions") {
          result = {
            id: "record-" + ++state.sequence,
            kind: "acquisition",
            giftId: gift.id,
            giftName: gift.name,
            quantity: String(body.quantity),
            unit: "unidad",
            date: body.date,
            recipient: "",
            provenance: body.provenance,
            totalCost: body.totalCost === null ? null : String(body.totalCost),
            reference: body.reference,
            notes: body.notes,
            existingStock: body.mode === "existing",
            createdByName: "Operador de ejemplo",
            createdAt: "2026-12-05T14:00:00Z",
            version: 1,
            voidedAt: null,
            stockStatus: body.mode === "existing" ? "none" : "completed",
          };
          state.records.push(result);
          if (body.mode !== "existing")
            state.catalog[0].stock = String(
              Number(state.catalog[0].stock) + body.quantity,
            );
        } else throw Error("Unhandled fixture POST " + path);
        state.byRequest.set(body.requestId, structuredClone(result));
        if (state.fail === "lost") {
          state.fail = "";
          throw TypeError("Respuesta perdida después de guardar");
        }
        return Response.json(result);
      }
      if (path === "/catalog") return Response.json(state.catalog);
      if (path === "/plans") {
        const pending = state.plans.filter(
          (p: any) =>
            !p.cancelledAt && Number(p.deliveredQuantity) < Number(p.quantity),
        );
        return Response.json({
          items: pending,
          total: pending.length,
          page: 1,
        });
      }
      if (path.startsWith("/plans/"))
        return Response.json(
          state.plans.find((p: any) => p.id === path.split("/")[2]),
        );
      if (path === "/history") {
        const items =
          parsed.searchParams.get("kind") === "plans"
            ? state.plans
            : state.records;
        return Response.json({ items, total: items.length, page: 1 });
      }
      if (path.startsWith("/operations/")) {
        const saved = state.byRequest.get(path.split("/")[2]);
        return saved
          ? Response.json(saved)
          : Response.json(
              { message: "Todavía no encontramos ese envío" },
              { status: 404 },
            );
      }
      if (path === "/lookup") return Response.json([]);
      if (path.startsWith("/events/")) return Response.json([]);
      throw Error("Unhandled fixture GET " + path);
    }),
  );
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const tree = () => (
    <QueryClientProvider client={qc}>
      <HospitalityGifts />
    </QueryClientProvider>
  );
  return { state, qc, tree, mount: () => render(tree()) };
}
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  access.allowed = true;
  vi.unstubAllGlobals();
});
const dialog = () => screen.getByRole("dialog");
it("no muestra presentes ni consulta datos sin su permiso específico", () => {
  access.allowed = false;
  setup().mount();
  expect(
    screen.getByText(
      "No tenés permiso para consultar presentes de Hospitalidad.",
    ),
  ).toBeInTheDocument();
  expect(fetch).not.toHaveBeenCalled();
});
it("programa para un destinatario escrito sin exigir huésped y no toca existencias hasta confirmar", async () => {
  const t = setup();
  t.mount();
  await screen.findByRole("heading", { name: gift.name });
  fireEvent.click(screen.getByRole("button", { name: "Programar entrega" }));
  const d = within(dialog());
  fireEvent.change(d.getByLabelText("Destinatario"), {
    target: { value: "Persona invitada no alojada" },
  });
  fireEvent.change(d.getByLabelText("Fecha prevista"), {
    target: { value: "2026-12-07" },
  });
  fireEvent.change(d.getByLabelText("Cantidad (unidad)"), {
    target: { value: "2" },
  });
  fireEvent.submit(d.getByRole("form", { name: "Registro de presente" }));
  await screen.findByText("Registro guardado.");
  expect(t.state.catalog[0].stock).toBe("10.000");
  expect(t.state.writes[0].path).toBe("/plans");
  expect(t.state.writes[0].body.guestId).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Pendientes" }));
  await screen.findByText("Para Persona invitada no alojada");
  fireEvent.click(
    screen
      .getAllByRole("button", { name: "Registrar entrega" })
      .find((b) => b.closest("article"))!,
  );
  const confirm = within(dialog());
  fireEvent.submit(confirm.getByRole("form", { name: "Registro de presente" }));
  await waitFor(() => expect(t.state.catalog[0].stock).toBe("8"));
  expect(t.state.writes[1].path).toBe("/plans/plan-1/confirm");
  expect(t.state.writes[1].body.date).toBe("2026-12-05");
});
it("distingue constancia de stock existente de un ingreso nuevo y no genera otra compra", async () => {
  const t = setup();
  t.mount();
  await screen.findByRole("heading", { name: gift.name });
  fireEvent.click(
    screen.getByRole("button", { name: "Registrar adquisición" }),
  );
  const d = within(dialog());
  fireEvent.change(d.getByLabelText("Cómo se incorpora"), {
    target: { value: "existing" },
  });
  fireEvent.change(d.getByLabelText("Cantidad (unidad)"), {
    target: { value: "5" },
  });
  fireEvent.submit(d.getByRole("form", { name: "Registro de presente" }));
  await screen.findByText("Registro guardado.");
  expect(t.state.writes[0].body.mode).toBe("existing");
  expect(t.state.catalog[0].stock).toBe("10.000");
  expect(t.state.writes).toHaveLength(1);
});
it("un resultado perdido se comprueba después de recargar sin guardar destinatarios en el navegador ni reenviar la entrega", async () => {
  const t = setup(),
    view = t.mount();
  await screen.findByRole("heading", { name: gift.name });
  fireEvent.click(screen.getByRole("button", { name: "Registrar entrega" }));
  const d = within(dialog());
  fireEvent.change(d.getByLabelText("Destinatario"), {
    target: { value: "Nombre confidencial de ejemplo" },
  });
  t.state.fail = "lost";
  fireEvent.submit(d.getByRole("form", { name: "Registro de presente" }));
  await waitFor(() => expect(d.getByLabelText("Destinatario")).toBeDisabled());
  await screen
    .findByText("Respuesta perdida después de guardar", {}, { timeout: 3000 })
    .catch(() => undefined);
  const metadata = sessionStorage.getItem(
    "hospitality-gifts-attempt:synthetic-gift-user",
  )!;
  expect(metadata).toContain("requestId");
  expect(metadata).not.toContain("confidencial");
  expect(JSON.parse(metadata)).toEqual({
    requestId: t.state.writes[0].body.requestId,
  });
  view.unmount();
  t.mount();
  await screen.findByText("Registro guardado.");
  expect(t.state.writes).toHaveLength(1);
  expect(t.state.records).toHaveLength(1);
  expect(t.state.catalog[0].stock).toBe("9");
  expect(
    sessionStorage.getItem("hospitality-gifts-attempt:synthetic-gift-user"),
  ).toBeNull();
});
it("reintenta explícitamente el mismo cuerpo y UUID, sin duplicar una entrega ya guardada", async () => {
  const t = setup();
  t.mount();
  await screen.findByRole("heading", { name: gift.name });
  fireEvent.click(screen.getByRole("button", { name: "Registrar entrega" }));
  const d = within(dialog());
  fireEvent.change(d.getByLabelText("Destinatario"), {
    target: { value: "Destinatario de ejemplo" },
  });
  t.state.fail = "lost";
  fireEvent.submit(d.getByRole("form", { name: "Registro de presente" }));
  await waitFor(() =>
    expect(
      d.getByRole("button", { name: "Cerrar y conservar el envío pendiente" }),
    ).toBeEnabled(),
  );
  fireEvent.click(
    d.getByRole("button", { name: "Cerrar y conservar el envío pendiente" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Reintentar el mismo envío" }),
  );
  await screen.findByText("Registro guardado.");
  expect(t.state.writes[0]).toEqual(t.state.writes[1]);
  expect(t.state.records).toHaveLength(1);
  expect(t.state.catalog[0].stock).toBe("9");
});
it("permite cancelar un envío incierto sin dejar al operador atrapado ni hacer un reenvío automático", async () => {
  const t = setup();
  t.mount();
  await screen.findByRole("heading", { name: gift.name });
  fireEvent.click(screen.getByRole("button", { name: "Registrar entrega" }));
  const d = within(dialog());
  fireEvent.change(d.getByLabelText("Destinatario"), {
    target: { value: "Invitado de ejemplo" },
  });
  t.state.fail = "not-saved";
  fireEvent.submit(d.getByRole("form", { name: "Registro de presente" }));
  await waitFor(() =>
    expect(
      d.getByRole("button", { name: "Cerrar y conservar el envío pendiente" }),
    ).toBeEnabled(),
  );
  fireEvent.click(
    d.getByRole("button", { name: "Cerrar y conservar el envío pendiente" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Cancelar envío pendiente" }),
  );
  await screen.findByText("Envío cancelado. No se creó un registro.");
  expect(t.state.records).toHaveLength(0);
  expect(
    screen.getByRole("button", { name: "Registrar entrega" }),
  ).toBeEnabled();
  expect(t.state.writes[1].path).toMatch(/\/operations\/.*\/abandon$/);
});
it("conserva lo escrito ante un cambio concurrente y actualiza la versión de la programación al pedirlo", async () => {
  const t = setup();
  t.state.plans.push({
    id: "plan-1",
    giftId: gift.id,
    giftName: gift.name,
    quantity: "2",
    deliveredQuantity: "0",
    unit: "unidad",
    date: "2026-12-07",
    recipient: "Destinatario inicial",
    occasion: "hospitality",
    notes: "",
    guestId: null,
    link: null,
    linkLabel: "",
    version: 1,
    createdByName: "Comercial de ejemplo",
    createdAt: "2026-12-05T14:00:00Z",
    cancelledAt: null,
  });
  t.mount();
  await screen.findByRole("heading", { name: gift.name });
  fireEvent.click(screen.getByRole("button", { name: "Pendientes" }));
  fireEvent.click(await screen.findByRole("button", { name: "Corregir" }));
  const d = within(dialog());
  fireEvent.change(d.getByLabelText("Destinatario"), {
    target: { value: "Destinatario corregido" },
  });
  fireEvent.change(d.getByLabelText("Motivo de la corrección"), {
    target: { value: "Corrección de ejemplo" },
  });
  t.state.fail = "conflict";
  fireEvent.submit(d.getByRole("form", { name: "Registro de presente" }));
  fireEvent.click(
    await d.findByRole("button", {
      name: "Actualizar datos sin borrar lo escrito",
    }),
  );
  await waitFor(() =>
    expect(
      d.queryByRole("button", {
        name: "Actualizar datos sin borrar lo escrito",
      }),
    ).not.toBeInTheDocument(),
  );
  expect(d.getByLabelText("Destinatario")).toHaveValue(
    "Destinatario corregido",
  );
  fireEvent.submit(d.getByRole("form", { name: "Registro de presente" }));
  await screen.findByText("Registro guardado.");
  expect(t.state.writes[1].body.expectedVersion).toBe(2);
  expect(t.state.writes[1].body.recipient).toBe("Destinatario corregido");
});
it("retira la información al revocar el permiso", async () => {
  const t = setup(),
    view = t.mount();
  await screen.findByRole("heading", { name: gift.name });
  access.allowed = false;
  view.rerender(t.tree());
  expect(
    screen.queryByRole("heading", { name: gift.name }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByText(
      "No tenés permiso para consultar presentes de Hospitalidad.",
    ),
  ).toBeInTheDocument();
});
