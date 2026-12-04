import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { HrMonthly } from "./hr-monthly";
vi.mock("@/App", () => ({
  useAuth: () => ({ user: { id: "synthetic-rrhh" } }),
}));
vi.mock("@/lib/date-utils", () => ({ getArgentinaToday: () => "2026-11-30" }));
const rights = {
  approve: true,
  confidential: true,
  global: true,
  export: true,
  busy: false,
};
const person = {
  id: "371c650d-751a-4a53-8bea-a6665bc0eaae",
  name: "Prueba, Pat",
  fileNumber: "T01",
  sector: "Spa",
  modality: "Permanente",
  hiredOn: "2020-01-01",
  endedOn: null,
  sourceHash: "a".repeat(64),
  days: [
    {
      date: "2026-11-01",
      minutes: 0,
      punchCount: 0,
      plannedMinutes: 0,
      anomalies: [],
    },
  ],
  pendingCorrections: 1,
  notes: [
    {
      id: "3363fdf3-c979-467a-adeb-954776f89693",
      type: "Licencia",
      kind: "solicitud",
      state: "aprobada",
      startOn: "2026-11-02",
      endOn: "2026-11-03",
      description: "Motivo médico que no se exporta",
      confidential: true,
      approved: true,
    },
  ],
  check: null,
};
const data = () => ({
  month: {
    period: "2026-11",
    from: "2026-11-01",
    to: "2026-11-30",
    generatedAt: "2026-11-30T20:00:00Z",
    people: [structuredClone(person)],
    fingerprint: "c".repeat(64),
  },
  versions: [] as any[],
});
function mount() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <HrMonthly rights={rights} />
    </QueryClientProvider>,
  );
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it("conserva el comentario cuando falla la revisión y exige observar los cambios antes de reintentar", async () => {
  const current: any = data(),
    writes: any[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: any) => {
      if (init?.method === "PUT") {
        const body = JSON.parse(init.body);
        writes.push(body);
        if (writes.length === 1) {
          current.month.people[0].sourceHash = "b".repeat(64);
          return Response.json(
            { message: "Cambió la novedad" },
            { status: 409 },
          );
        }
        current.month.people[0].check = {
          ...body,
          version: 1,
          reviewer: "RRHH",
          reviewedAt: "2026-11-30T20:00:00Z",
        };
        return Response.json({ version: 1 });
      }
      return Response.json(current);
    }),
  );
  mount();
  await userEvent.click(await screen.findByRole("button", { name: "Revisar" }));
  expect(
    screen.getByText("Sin fichadas; no indica ausencia"),
  ).toBeInTheDocument();
  await userEvent.type(
    screen.getByLabelText("Observaciones de RRHH"),
    "Pendiente de confirmar una salida",
  );
  fireEvent.submit(
    screen.getByRole("button", { name: "Guardar revisión" }).closest("form")!,
  );
  await screen.findByRole("alert");
  expect(screen.getByLabelText("Observaciones de RRHH")).toHaveValue(
    "Pendiente de confirmar una salida",
  );
  expect(
    screen.getByRole("button", { name: "Guardar revisión" }),
  ).toBeDisabled();
  await userEvent.click(
    screen.getByRole("button", {
      name: "Usar datos actuales conservando el borrador",
    }),
  );
  fireEvent.submit(
    screen.getByRole("button", { name: "Guardar revisión" }).closest("form")!,
  );
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(writes[1].sourceHash).toBe("b".repeat(64));
  expect(writes[1].comment).toBe(writes[0].comment);
});
it("reintenta la misma versión con la misma referencia después de una respuesta perdida", async () => {
  const current = data(),
    writes: any[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: any) => {
      if (init?.method === "POST") {
        writes.push(JSON.parse(init.body));
        return Response.json(
          { message: "Respuesta no confirmada" },
          { status: 503 },
        );
      }
      return Response.json(current);
    }),
  );
  mount();
  const button = await screen.findByRole("button", {
    name: "Guardar nueva versión del mes",
  });
  await userEvent.type(
    screen.getByLabelText("Observaciones de esta versión"),
    "Con observaciones pendientes",
  );
  fireEvent.submit(button.closest("form")!);
  await screen.findByRole("alert");
  expect(screen.getByLabelText("Observaciones de esta versión")).toHaveValue(
    "Con observaciones pendientes",
  );
  expect(screen.getByLabelText("Observaciones de esta versión")).toBeDisabled();
  fireEvent.submit(
    screen
      .getByRole("button", { name: "Reintentar el mismo envío" })
      .closest("form")!,
  );
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(writes[1]).toEqual(writes[0]);
});
it("muestra la versión y sus archivos, omite motivos clínicos del detalle exportable y marca entrega sólo con una acción explícita", async () => {
  const current = data(),
    writes: any[] = [];
  const id = "ad85089b-6cf0-498c-ac27-604781d23f10";
  current.versions.push({
    id,
    period: "2026-11",
    revision: 1,
    createdAt: "2026-11-30T20:00:00Z",
    createdBy: "RRHH",
    people: 1,
    reviewed: 0,
    comment: "",
    delivered: null,
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: any) => {
      if (init?.method === "POST") {
        writes.push({ url, body: JSON.parse(init.body) });
        current.versions[0].delivered = {
          at: "2026-11-30T20:30:00Z",
          by: "RRHH",
          note: "Entrega manual",
        };
        return new Response(null, { status: 204 });
      }
      if (url.includes("/monthly/reports/"))
        return Response.json({
          id,
          revision: 1,
          month: current.month,
          comment: "",
        });
      return Response.json(current);
    }),
  );
  mount();
  await userEvent.click(
    await screen.findByRole("button", {
      name: "Versión 1 · 0/1 revisados · Preparada",
    }),
  );
  const link = await screen.findByRole("link", {
    name: "Descargar novedades validadas",
  });
  expect(link).toHaveAttribute(
    "href",
    `/api/hr/monthly/reports/${id}/export?kind=notes`,
  );
  expect(
    screen.queryByText("Motivo médico que no se exporta"),
  ).not.toBeInTheDocument();
  expect(writes).toHaveLength(0);
  fireEvent.submit(
    screen
      .getByRole("button", { name: "Marcar esta versión como entregada" })
      .closest("form")!,
  );
  await screen.findByText(/Marcada como entregada/);
  expect(writes).toHaveLength(1);
});

it("recupera la versión ya guardada al consultar el historial después de perderse la respuesta", async () => {
  const current = data(),
    writes: any[] = [];
  const id = "ae58977f-c948-4bce-b0b0-49659d6adee9";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: any) => {
      if (init?.method === "POST") {
        const body = JSON.parse(init.body);
        writes.push(body);
        current.versions.push({
          id,
          requestId: body.requestId,
          period: body.period,
          revision: 1,
          people: 1,
          reviewed: 0,
          createdAt: "2026-11-30T20:00:00Z",
          createdBy: "RRHH",
          comment: body.comment,
          delivered: null,
        });
        return Response.json(
          { message: "Se perdió la respuesta" },
          { status: 503 },
        );
      }
      if (url.includes("/monthly/reports/"))
        return Response.json({
          id,
          revision: 1,
          month: current.month,
          comment: "Resumen recuperado",
        });
      return Response.json(current);
    }),
  );
  mount();
  fireEvent.submit(
    (
      await screen.findByRole("button", {
        name: "Guardar nueva versión del mes",
      })
    ).closest("form")!,
  );
  await screen.findByRole("link", { name: "Descargar resumen" });
  expect(writes).toHaveLength(1);
  expect(
    screen.getByRole("button", { name: "Guardar nueva versión del mes" }),
  ).toBeEnabled();
});
