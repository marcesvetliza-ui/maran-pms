import {
  render,
  screen,
  waitFor,
  cleanup,
  fireEvent,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, it, expect, vi } from "vitest";
import { HR_ACCESS } from "@shared/hr";
import { HrDashboard, HrAttendance, EmployeeContracts } from "./hr-operations";
const permissions = vi.hoisted(() => new Set<string>());
vi.mock("@/App", () => ({
  useAuth: () => ({
    user: { id: "operator" },
    hasPermission: (key: string) => permissions.has(key),
  }),
}));
afterEach(() => {
  cleanup();
  permissions.clear();
  vi.unstubAllGlobals();
});
const data = {
  date: "2026-12-01",
  generatedAt: "2026-12-01T15:00:00Z",
  people: [
    { id: "one", fileNumber: "001", name: "Ejemplo, Pat", sector: "Spa" },
  ],
  notes: [
    {
      id: "note",
      employeeId: "one",
      type: "Ausencia autorizada",
      startOn: "2026-12-01",
      endOn: "2026-12-01",
    },
  ],
  contracts: [],
  shifts: [],
  attendanceVisible: true,
  attendance: [
    {
      employeeId: "one",
      present: false,
      since: null,
      minutes: 0,
      anomalies: ["Recepción desactualizada"],
      punches: [],
      corrections: [],
    },
  ],
};
function mount(node: React.ReactNode) {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {node}
    </QueryClientProvider>,
  );
}
it("resume el día, distingue falta de datos y abre el legajo sin navegar fuera del PMS", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(data)),
  );
  const open = vi.fn();
  mount(<HrDashboard open={open} pending={{ notes: [], documents: [] }} />);
  expect(
    await screen.findByText("Recepción desactualizada"),
  ).toBeInTheDocument();
  expect(
    screen.getByText("Ausencia autorizada · 01/12/2026 al 01/12/2026"),
  ).toBeInTheDocument();
  await userEvent.click(
    screen.getAllByRole("button", { name: "Ejemplo, Pat" })[0],
  );
  expect(open).toHaveBeenCalledWith("one");
  expect(screen.queryByText(/Texto clínico/)).not.toBeInTheDocument();
  expect(screen.getByText(/No hay contratos que venzan/)).toBeInTheDocument();
});
it("consultar asistencia no habilita importaciones, claves ni aprobación", async () => {
  permissions.add(HR_ACCESS.attendance);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(data)),
  );
  mount(<HrAttendance busy={false} />);
  expect(await screen.findByText("Ejemplo, Pat")).toBeInTheDocument();
  expect(screen.queryByText("Fichador e importación")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Solicitar corrección" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("Programar un turno")).not.toBeInTheDocument();
});
it("importar fichadas sin configurar RRHH no habilita la carga masiva de identidades", async () => {
  permissions.add(HR_ACCESS.attendance); permissions.add(HR_ACCESS.attendanceWrite);
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.endsWith("/clock-sources") ? [{ id: "clock", name: "Reloj de prueba", active: true }] : data)));
  mount(<HrAttendance busy={false} />);
  await screen.findByText("Reloj de prueba");
  fireEvent.change(screen.getByLabelText("Origen"), { target: { value: "clock" } });
  expect(screen.queryByRole("button", { name: "Cargar CSV de códigos" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Vincular código" })).not.toBeInTheDocument();
});
it("la edición de un contrato conserva expectedVersion y no modifica el legajo", async () => {
  permissions.add(HR_ACCESS.edit);
  const fetch = vi.fn(async (_url: string, options?: RequestInit) =>
    Response.json(
      options?.method
        ? {}
        : [
            {
              id: "contract",
              data: {
                kind: "Extra",
                startsOn: "2026-12-01",
                endsOn: "2026-12-02",
                position: "Evento",
              },
              active: true,
              version: 3,
            },
          ],
    ),
  );
  vi.stubGlobal("fetch", fetch);
  mount(<EmployeeContracts id="one" busy={false} />);
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Editar contrato" }),
  );
  await user.clear(screen.getByLabelText("Puesto"));
  await user.type(screen.getByLabelText("Puesto"), "Otro evento");
  fireEvent.submit(
    screen.getByRole("button", { name: "Guardar contrato" }).closest("form")!,
  );
  await waitFor(() =>
    expect(
      fetch.mock.calls.some(
        ([url, options]) =>
          url === "/api/hr/employees/one/contracts/contract" &&
          options?.method === "PUT",
      ),
    ).toBe(true),
  );
  const body = fetch.mock.calls.find(([, o]) => o?.method === "PUT")?.[1]?.body;
  expect(JSON.parse(String(body))).toMatchObject({
    position: "Otro evento",
    expectedVersion: 3,
  });
  expect(
    fetch.mock.calls.some(([url]) => url === "/api/hr/employees/one"),
  ).toBe(false);
});
