import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { apiRequest } from "@/lib/queryClient";
import { HrClockIdentityImport } from "./hr-clock-identity-import";
vi.mock("@/lib/queryClient", async original => ({ ...(await original<typeof import("@/lib/queryClient")>()), apiRequest: vi.fn() }));
const people = [{ id: "person1", fileNumber: "LEG-01", name: "Prueba, Ana" }, { id: "person2", fileNumber: "LEG-02", name: "Prueba, Luis" }];
let identities: Array<{ code: string; employeeId: string }>;
let failSecond: boolean;
const writes = () => vi.mocked(apiRequest).mock.calls.filter(call => call[0] === "PUT");
beforeEach(() => {
  identities = []; failSecond = false;
  vi.mocked(apiRequest).mockReset().mockImplementation(async (method, _path, body: any) => {
    if (method === "GET") return Response.json(identities);
    if (failSecond && body.code === "002") throw Error("Falla simulada");
    identities.push({ code: body.code, employeeId: body.employeeId });
    return new Response(null, { status: 204 });
  });
});
async function setup(text = "codigo_fichador;legajo_pms;nombre_sou\n001;LEG-01;Nombre de referencia\n002;LEG-02;Otro nombre") {
  const onRunningChange = vi.fn();
  render(<QueryClientProvider client={new QueryClient()}><HrClockIdentityImport sourceId="source" people={people} disabled={false} onRunningChange={onRunningChange} /></QueryClientProvider>);
  await userEvent.click(screen.getByRole("button", { name: "Cargar CSV de códigos" }));
  const file = new File([text], "vinculos.csv", { type: "text/csv" });
  Object.defineProperty(file, "text", { value: async () => text });
  fireEvent.change(screen.getByLabelText("Planilla de códigos y legajos"), { target: { files: [file] } });
  return onRunningChange;
}
it("reviews explicit legajos, preserves leading zeros, and writes only after confirmation", async () => {
  const busy = await setup();
  const confirm = await screen.findByRole("button", { name: "Confirmar 2 vínculos" });
  expect(screen.getByText("001")).toBeInTheDocument();
  expect(screen.getByText("Prueba, Ana")).toBeInTheDocument();
  expect(writes()).toHaveLength(0);
  await userEvent.click(confirm);
  await screen.findByText("2 de 2 vínculos confirmados.");
  expect(writes().map(call => call[2])).toEqual([{ code: "001", employeeId: "person1", expectedEmployeeId: null }, { code: "002", employeeId: "person2", expectedEmployeeId: null }]);
  expect(writes().every(call => call[1] === "/api/hr/clock-sources/source/identities")).toBe(true);
  expect(busy.mock.calls).toEqual([[true], [false]]);
});
it("does not create employees or match by name when a legajo is missing", async () => {
  await setup("codigo_fichador;legajo_pms;nombre_sou\n001;MISSING;Prueba Ana");
  expect(await screen.findByRole("alert")).toHaveTextContent("legajo no se encuentra");
  expect(vi.mocked(apiRequest)).not.toHaveBeenCalled();
});
it("rejects duplicate clock codes before writing", async () => {
  await setup("codigo_fichador;legajo_pms\n001;LEG-01\n001;LEG-02");
  expect(await screen.findByRole("alert")).toHaveTextContent("código de fichador repetido");
  expect(writes()).toHaveLength(0);
});
it("close cancels the reviewed list without writing", async () => {
  await setup(); await screen.findByRole("button", { name: "Confirmar 2 vínculos" });
  await userEvent.click(screen.getByRole("button", { name: "Cerrar carga de códigos" }));
  expect(screen.queryByRole("button", { name: "Confirmar 2 vínculos" })).not.toBeInTheDocument();
  expect(writes()).toHaveLength(0);
});
it("does not overwrite a code that is now linked to another employee", async () => {
  await setup(); await screen.findByRole("button", { name: "Confirmar 2 vínculos" });
  identities = [{ code: "001", employeeId: "other" }];
  await userEvent.click(screen.getByRole("button", { name: "Confirmar 2 vínculos" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("ya está vinculado a otro legajo");
  expect(writes()).toHaveLength(0);
});
it("preserves partial progress and retry skips links already saved", async () => {
  failSecond = true;
  await setup(); await screen.findByRole("button", { name: "Confirmar 2 vínculos" });
  await userEvent.click(screen.getByRole("button", { name: "Confirmar 2 vínculos" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Falla simulada");
  expect(screen.getByRole("status")).toHaveTextContent("1 de 2");
  failSecond = false;
  await userEvent.click(screen.getByRole("button", { name: "Confirmar 2 vínculos" }));
  await screen.findByText("2 de 2 vínculos confirmados.");
  expect(writes().filter(call => (call[2] as any).code === "001")).toHaveLength(1);
  await waitFor(() => expect(identities).toHaveLength(2));
});
