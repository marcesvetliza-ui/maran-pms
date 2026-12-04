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
import Page, { BankStatementImport } from "./bank-reconciliation";
const permissions = vi.hoisted(() => ({ allowed: true }));
vi.mock("@/App", () => ({
  useAuth: () => ({
    user: { id: "synthetic-user" },
    hasPermission: () => permissions.allowed,
  }),
}));
const line = {
  id: "c017b0ab-e3b1-4adf-bb2d-bff2b0c4df50",
  date: "2026-11-05",
  description: "Acreditación sintética",
  reference: "REF-1",
  amount: "90.00",
  row: 2,
  account: "Banco sintético",
  currency: "ARS",
  allocated: "0.00",
  remaining: "90.00",
  status: "pending",
  note: "",
  version: 1,
  excludedReason: null,
};
const cash = {
  kind: "cash",
  id: "cash-1",
  date: "2026-11-05",
  label: "Cobro sintético",
  reference: "C-1",
  method: "tarjeta_credito",
  amount: "100.00",
  used: "0.00",
  remaining: "100.00",
  fingerprint: "a".repeat(64),
};
const fee = {
  kind: "document",
  id: "42",
  date: "2026-11-05",
  label: "LIQ-TARJETA 42",
  reference: "42",
  method: "LIQ-TARJETA",
  amount: "-10.00",
  used: "0.00",
  remaining: "10.00",
  fingerprint: "b".repeat(64),
  deductions: { expenses: "8.00", taxCredits: "2.00" },
};
function setup() {
  const writes: any[] = [],
    state = { fail: false, version: 1, detailReads: 0, sourceReads: 0 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: any) => {
      const path = url.replace("/api/bank-reconciliation", "").split("?")[0];
      if (init?.method && init.method !== "GET") {
        writes.push({ path, body: JSON.parse(init.body) });
        if (path === "/preview")
          return Response.json({
            rows: [
              {
                date: "2026-11-05",
                description: "Crédito",
                amount: "90.00",
                reference: "1",
                row: 2,
                duplicate: false,
              },
            ],
            newCount: 1,
            duplicateCount: 0,
            errors: [],
          });
        if (state.fail) throw new TypeError("Failed to fetch");
        return Response.json(
          path === "/imports"
            ? { id: "i1", newCount: 1, duplicateCount: 0 }
            : { id: "r1" },
        );
      }
      if (path === "/lines")
        return Response.json({
          items: [line],
          total: 1,
          accounts: [{ key: "bank", label: "Banco sintético" }],
        });
      if (path === "/lines/" + line.id) {
        state.detailReads++;
        return Response.json({
          line: { ...line, version: state.version },
          groups: [],
        });
      }
      if (path === "/sources") {
        state.sourceReads++;
        return Response.json({ items: [cash, fee], total: 2, page: 1 });
      }
      if (path === "/imports") return Response.json([]);
      throw Error("Unhandled fixture URL " + url);
    }),
  );
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const mount = (element: React.ReactNode = <Page />) =>
    render(<QueryClientProvider client={qc}>{element}</QueryClientProvider>);
  return { writes, state, mount };
}
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  permissions.allowed = true;
  vi.unstubAllGlobals();
});
it("no consulta información financiera sin el permiso de conciliación", () => {
  permissions.allowed = false;
  const t = setup();
  t.mount();
  expect(screen.getByText(/Necesitás el permiso/)).toBeInTheDocument();
  expect(fetch).not.toHaveBeenCalled();
});
it("exige una vista previa antes de guardar el extracto y conserva el identificador al reintentar", async () => {
  const t = setup();
  t.mount(<BankStatementImport onImported={() => {}} />);
  fireEvent.change(screen.getByLabelText("Banco y cuenta"), {
    target: { value: "Banco prueba" },
  });
  fireEvent.change(screen.getByLabelText("Contenido CSV"), {
    target: { value: "Fecha;Detalle;Ref;Importe\n05/11/2026;Crédito;1;90,00" },
  });
  expect(
    screen.queryByRole("button", { name: "Confirmar importación" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Revisar importación" }));
  await screen.findByRole("button", { name: "Confirmar importación" });
  t.state.fail = true;
  fireEvent.click(
    screen.getByRole("button", { name: "Confirmar importación" }),
  );
  await screen.findByText(/respuesta no pudo confirmarse/);
  expect(screen.getByLabelText("Banco y cuenta")).toBeDisabled();
  fireEvent.click(
    screen.getByRole("button", { name: "Reintentar la misma importación" }),
  );
  await waitFor(() =>
    expect(t.writes.filter((w) => w.path === "/imports")).toHaveLength(2),
  );
  const bodies = t.writes
    .filter((w) => w.path === "/imports")
    .map((w) => w.body);
  expect(bodies[0]).toEqual(bodies[1]);
});
it("vincula bruto menos deducciones, muestra la diferencia y conserva el envío ante un fallo de red", async () => {
  const t = setup();
  t.mount();
  fireEvent.click(
    await screen.findByRole("button", { name: "Revisar movimiento" }),
  );
  await screen.findByText("Vincular cobros y deducciones existentes");
  const search = screen
    .getByRole("button", { name: "Buscar cobros y comprobantes" })
    .closest("form")!;
  fireEvent.submit(search);
  const buttons = await screen.findAllByRole("button", { name: "Seleccionar" });
  fireEvent.click(buttons[0]);
  expect(
    screen.getByRole("button", { name: "Confirmar conciliación" }),
  ).toBeDisabled();
  fireEvent.click(buttons[1]);
  expect(
    screen.getByRole("button", { name: "Confirmar conciliación" }),
  ).toBeEnabled();
  t.state.fail = true;
  fireEvent.click(
    screen.getByRole("button", { name: "Confirmar conciliación" }),
  );
  await screen.findByRole("alert");
  expect(
    screen.getByLabelText("Importe del extracto a conciliar"),
  ).toBeDisabled();
  expect(
    sessionStorage.getItem(
      `bank-reconciliation-attempt:synthetic-user:${line.id}`,
    ),
  ).toContain("requestId");
  fireEvent.click(
    screen.getByRole("button", { name: "Reintentar el mismo envío" }),
  );
  await waitFor(() =>
    expect(t.writes.filter((w) => w.path === "/reconcile")).toHaveLength(2),
  );
  const bodies = t.writes
    .filter((w) => w.path === "/reconcile")
    .map((w) => w.body);
  expect(bodies[0]).toEqual(bodies[1]);
  expect(bodies[0].sources.map((s: any) => s.amount)).toEqual([
    "100.00",
    "10.00",
  ]);
});
it("guardar una observación no crea una conciliación", async () => {
  const t = setup();
  t.mount();
  fireEvent.click(
    await screen.findByRole("button", { name: "Revisar movimiento" }),
  );
  fireEvent.change(await screen.findByLabelText("Observación de seguimiento"), {
    target: { value: "Esperar liquidación" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Guardar observación" }));
  await waitFor(() => expect(t.writes).toHaveLength(1));
  expect(t.writes[0]).toEqual({
    path: "/lines/" + line.id,
    body: { version: 1, note: "Esperar liquidación", excludedReason: null },
  });
});
it("actualiza cambios de otra computadora conservando el borrador, y permite repetir una consulta", async () => {
  const t = setup();
  t.mount();
  fireEvent.click(
    await screen.findByRole("button", { name: "Revisar movimiento" }),
  );
  fireEvent.change(await screen.findByLabelText("Observación de seguimiento"), {
    target: { value: "Mi observación en curso" },
  });
  t.state.version = 2;
  fireEvent.click(
    screen.getByRole("button", { name: "Actualizar información" }),
  );
  await waitFor(() => expect(t.state.detailReads).toBe(2));
  expect(screen.getByLabelText("Observación de seguimiento")).toHaveValue(
    "Mi observación en curso",
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Actualizar información" }),
    ).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Guardar observación" }));
  await waitFor(() => expect(t.writes[0]?.body.version).toBe(2));
  const form = screen
    .getByRole("button", { name: "Buscar cobros y comprobantes" })
    .closest("form")!;
  fireEvent.submit(form);
  await waitFor(() => expect(t.state.sourceReads).toBe(1));
  fireEvent.submit(form);
  await waitFor(() => expect(t.state.sourceReads).toBe(2));
});
