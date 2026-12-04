import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, it, expect, vi } from "vitest";
import { MonthlyFinancialClose } from "./monthly-financial-close";
const access = vi.hoisted(() => ({ allowed: true }));
vi.mock("@/App", () => ({
  useAuth: () => ({
    user: { id: "synthetic-user" },
    hasPermission: () => access.allowed,
  }),
}));
vi.mock("@/lib/date-utils", () => ({ getArgentinaToday: () => "2026-12-04" }));
const initial = {
  schemaVersion: 1,
  period: "2026-12",
  from: "2026-12-01",
  to: "2026-12-31",
  currency: "ARS",
  provisional: true,
  managementReport: {},
  sections: [
    {
      id: "collections",
      label: "Cobros registrados en Caja",
      criterion:
        "Ingresos originales por fecha de Argentina; no se vuelven a registrar.",
      metrics: [
        {
          key: "total",
          label: "Cobros registrados",
          value: "100.00",
          unit: "money",
        },
      ],
      evidence: [],
      warnings: ["Hay cobros pendientes. Se puede aprobar con observaciones."],
    },
  ],
};
function setup(savedInitially = false) {
  const state: any = {
    payload: structuredClone(initial),
    fingerprint: "a".repeat(64),
    versions: [],
    fail: "",
    writes: [],
    byRequest: new Map(),
    reads: 0,
  };
  if (savedInitially)
    state.versions.push({
      id: "saved-1",
      period: "2026-12",
      version: 1,
      fingerprint: state.fingerprint,
      payload: structuredClone(initial),
      note: "Pendiente documentado",
      reason: "",
      createdBy: "Administración",
      createdAt: "2026-12-04T01:30:00Z",
      requestId: "saved-request",
    });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: any) => {
      const parsed = new URL(url, "http://fixture.invalid"),
        path = parsed.pathname.replace("/api/monthly-financial-close", "");
      if (init?.method === "POST") {
        const body = JSON.parse(init.body);
        state.writes.push(body);
        if (state.fail === "conflict") {
          state.fail = "";
          return Response.json(
            { message: "El informe cambió desde que lo consultaste" },
            { status: 409 },
          );
        }
        const old = state.byRequest.get(body.requestId);
        if (old) return Response.json(old);
        const version = {
          id: "saved-" + (state.versions.length + 1),
          period: body.period,
          version: state.versions.length + 1,
          fingerprint: body.fingerprint,
          payload: structuredClone(state.payload),
          note: body.note,
          reason: body.reason,
          createdBy: "Administración",
          createdAt: "2026-12-04T01:30:00Z",
          requestId: body.requestId,
        };
        state.versions.push(version);
        state.byRequest.set(body.requestId, version);
        if (state.fail === "lost") {
          state.fail = "";
          throw new TypeError("Failed to fetch");
        }
        return Response.json(version);
      }
      if (path === "/preview") {
        state.reads++;
        return Response.json({
          data: state.payload,
          fingerprint: state.fingerprint,
          latest: state.versions.at(-1) ?? null,
          changed:
            !!state.versions.length &&
            state.versions.at(-1).fingerprint !== state.fingerprint,
          observedAt: "2026-12-04T01:30:00Z",
        });
      }
      if (path === "/versions") return Response.json(state.versions);
      if (path.endsWith("/compare"))
        return Response.json({
          changed: true,
          provisionalChanged: false,
          differences: [
            {
              section: "collections",
              label: "Cobros registrados en Caja",
              criterionChanged: false,
              warningsChanged: false,
              metrics: [
                {
                  label: "Cobros registrados",
                  before: "100.00",
                  after: "105.00",
                  unit: "money",
                },
              ],
              records: [],
            },
          ],
        });
      if (path.startsWith("/versions/"))
        return Response.json(
          state.versions.find((v: any) => v.id === path.split("/")[2]),
        );
      throw Error("Unhandled fixture request " + url);
    }),
  );
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const mount = () =>
    render(
      <QueryClientProvider client={qc}>
        <MonthlyFinancialClose />
      </QueryClientProvider>,
    );
  return { state, mount };
}
afterEach(() => {
  cleanup();
  access.allowed = true;
  sessionStorage.clear();
  vi.unstubAllGlobals();
});
it("no consulta datos sin el permiso mensual", () => {
  access.allowed = false;
  const t = setup();
  t.mount();
  expect(
    screen.getByText("No tenés acceso a la revisión mensual."),
  ).toBeInTheDocument();
  expect(fetch).not.toHaveBeenCalled();
});
it("permite aprobar con pendientes, exige revisión explícita y recupera un resultado perdido sin duplicar", async () => {
  const t = setup();
  t.mount();
  await screen.findByText(
    "Hay cobros pendientes. Se puede aprobar con observaciones.",
  );
  expect(
    screen.getByRole("button", { name: "Aprobar versión 1" }),
  ).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Observaciones de la revisión"), {
    target: { value: "Pendiente de conciliación documentado" },
  });
  fireEvent.click(
    screen.getByLabelText(
      "Revisé los criterios, importes y observaciones de este informe",
    ),
  );
  t.state.fail = "lost";
  fireEvent.submit(
    screen.getByRole("form", { name: "Aprobar revisión mensual" }),
  );
  await screen.findByRole("button", { name: "Reintentar la misma aprobación" });
  expect(screen.getByLabelText("Observaciones de la revisión")).toBeDisabled();
  expect(
    sessionStorage.getItem("financial-close:synthetic-user:2026-12:attempt"),
  ).toContain("requestId");
  fireEvent.click(
    screen.getByRole("button", { name: "Reintentar la misma aprobación" }),
  );
  await screen.findByText(
    "Versión 1 guardada. La operación diaria continúa habilitada.",
  );
  expect(t.state.versions).toHaveLength(1);
  expect(t.state.writes[0]).toEqual(t.state.writes[1]);
  expect(t.state.writes[0].note).toBe("Pendiente de conciliación documentado");
  expect(
    screen.queryByRole("form", { name: "Aprobar revisión mensual" }),
  ).not.toBeInTheDocument();
});
it("conserva observaciones ante cambios de otro operador y requiere volver a revisar", async () => {
  const t = setup();
  t.mount();
  const notes = await screen.findByLabelText("Observaciones de la revisión");
  fireEvent.change(notes, { target: { value: "Mi borrador de revisión" } });
  fireEvent.click(
    screen.getByLabelText(
      "Revisé los criterios, importes y observaciones de este informe",
    ),
  );
  t.state.fail = "conflict";
  fireEvent.submit(
    screen.getByRole("form", { name: "Aprobar revisión mensual" }),
  );
  await screen.findByRole("alert");
  expect(notes).toHaveValue("Mi borrador de revisión");
  expect(
    screen.getByLabelText(
      "Revisé los criterios, importes y observaciones de este informe",
    ),
  ).not.toBeChecked();
  t.state.fingerprint = "b".repeat(64);
  t.state.payload.sections[0].metrics[0].value = "105.00";
  fireEvent.click(screen.getByRole("button", { name: "Actualizar informe" }));
  await waitFor(() => expect(t.state.reads).toBe(2));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Actualizar informe" }),
    ).toBeEnabled(),
  );
  expect(notes).toHaveValue("Mi borrador de revisión");
  fireEvent.click(
    screen.getByLabelText(
      "Revisé los criterios, importes y observaciones de este informe",
    ),
  );
  fireEvent.submit(
    screen.getByRole("form", { name: "Aprobar revisión mensual" }),
  );
  await screen.findByText(/Versión 1 guardada/);
  expect(t.state.writes[1].fingerprint).toBe("b".repeat(64));
  expect(t.state.writes[1].note).toBe("Mi borrador de revisión");
});
it("abrir y comparar una versión es de lectura y mantiene el informe guardado", async () => {
  const t = setup(true);
  t.mount();
  fireEvent.click(await screen.findByRole("button", { name: "Versión 1" }));
  await screen.findByText("Versión 1 · lectura del informe guardado");
  expect(
    screen.getByText("Observaciones: Pendiente documentado"),
  ).toBeInTheDocument();
  expect(t.state.writes).toHaveLength(0);
  t.state.payload.sections[0].metrics[0].value = "105.00";
  fireEvent.click(
    screen.getByRole("button", { name: "Comparar con datos actuales" }),
  );
  await screen.findByText(/100,00.*105,00/);
  expect(t.state.versions[0].payload.sections[0].metrics[0].value).toBe(
    "100.00",
  );
  expect(t.state.writes).toHaveLength(0);
});
