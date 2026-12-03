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
import { HrVacations, HrCompensation } from "./hr-planning";
vi.mock("@/App", () => ({
  useAuth: () => ({ user: { id: "synthetic-operator" } }),
}));
const rights = {
  edit: true,
  approve: true,
  confidential: true,
  global: true,
  busy: false,
};
const person = {
  id: "d2409a70-2c5f-4183-9b02-bb387a1acc32",
  fileNumber: "T1",
  name: "Ejemplo, Pat",
  sector: "Spa",
  endedOn: null,
  hiredOn: "2023-01-01",
  account: {
    period: 2026,
    assignedDays: 14,
    carriedDays: 0,
    openingUsedDays: 0,
    version: 0,
  },
  totals: {
    assigned: 14,
    carried: 0,
    taken: 0,
    planned: 0,
    requested: 0,
    available: 14,
  },
  bookings: [],
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function mount(node: React.ReactNode) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {node}
    </QueryClientProvider>,
  );
}
it("muestra ausencia y vacaciones por separado y conserva el envío después de una respuesta fallida", async () => {
  const writes: any[] = [];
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
      return Response.json([person]);
    }),
  );
  mount(<HrVacations rights={rights} />);
  await userEvent.click(
    await screen.findByRole("button", { name: "Ver / cargar" }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Registrar ausencia" }),
  );
  fireEvent.change(screen.getByLabelText("Ausente desde"), {
    target: { value: "2027-03-08" },
  });
  fireEvent.change(screen.getByLabelText("Ausente hasta, inclusive"), {
    target: { value: "2027-03-23" },
  });
  fireEvent.change(screen.getByLabelText("Francos anexos al inicio"), {
    target: { value: "1" },
  });
  fireEvent.change(screen.getByLabelText("Francos anexos al final"), {
    target: { value: "1" },
  });
  expect(
    screen.getByText(
      "16 días de ausencia · 14 días de vacaciones a descontar · 2 francos anexos.",
    ),
  ).toBeInTheDocument();
  fireEvent.submit(
    screen.getByRole("button", { name: "Guardar ausencia" }).closest("form")!,
  );

  await waitFor(() => expect(writes).toHaveLength(1));
  expect(
    await screen.findByText("Respuesta no confirmada"),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("Ausente desde")).toHaveValue("2027-03-08");
  fireEvent.submit(
    screen.getByRole("button", { name: "Guardar ausencia" }).closest("form")!,
  );
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(writes[0].requestId).toBe(writes[1].requestId);
  fireEvent.change(screen.getByLabelText("Observaciones"), {
    target: { value: "Consulta corregida después del error" },
  });
  fireEvent.submit(
    screen.getByRole("button", { name: "Guardar ausencia" }).closest("form")!,
  );
  await waitFor(() => expect(writes).toHaveLength(3));
  expect(writes[2].requestId).toBe(writes[0].requestId);
  expect(writes[0]).toMatchObject({
    period: 2026,
    startOn: "2027-03-08",
    endOn: "2027-03-23",
    restBefore: 1,
    restAfter: 1,
  });
});
it("la lectura de vacaciones no habilita cargas ni ajustes", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json([person])),
  );
  mount(
    <HrVacations
      rights={{ ...rights, edit: false, approve: false }}
      employeeId={person.id}
    />,
  );
  expect(await screen.findByText("Ejemplo, Pat")).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Guardar saldo" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Registrar ausencia" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByText("Importar datos de planilla"),
  ).not.toBeInTheDocument();
});
it("una referencia sin cargas del empleador no se presenta como costo total", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      Response.json(
        url.includes("/pay-scales")
          ? []
          : {
              scale: null,
              asOf: "2026-12-03",
              employees: [
                {
                  id: person.id,
                  name: person.name,
                  fileNumber: "T1",
                  sector: "Spa",
                  compensation: { level: 1, basis: "monthly" },
                  cost: {
                    rate: "1300.00",
                    base: "1300.00",
                    withExtras: "1300.00",
                    estimatedCost: null,
                  },
                },
              ],
            },
      ),
    ),
  );
  mount(<HrCompensation rights={{ ...rights, edit: false }} />);
  expect(await screen.findByText("Pendiente de completar")).toBeInTheDocument();
  expect(screen.getByText("Costo estimado con cargas")).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Asignar / actualizar" }),
  ).not.toBeInTheDocument();
  expect(screen.getAllByText(/1.300,00/).length).toBeGreaterThan(0);
});
