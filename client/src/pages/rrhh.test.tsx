import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { HR_ACCESS } from "@shared/hr";
import HrPage from "./rrhh";

const permissions = vi.hoisted(() => new Set<string>());
vi.mock("@/App", () => ({
  useAuth: () => ({ user: { id: "usuario-prueba" }, hasPermission: (permission: string) => permissions.has(permission) }),
}));

const employee = {
  id: "48a9a230-07e0-4b0b-a17e-f0ae67ab6fee", version: 0, fileNumber: "RR-001",
  sector: "Spa", effectiveOn: "2025-01-01", endedOn: null,
  data: { firstName: "Pat", lastName: "Ejemplo", modality: "Extra" },
};

const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
function mount() {
  window.history.replaceState(null, "", "/rrhh");
  return render(<QueryClientProvider client={new QueryClient()}>
    <HrPage />
  </QueryClientProvider>);
}

afterEach(() => {
  cleanup();
  permissions.clear();
  vi.unstubAllGlobals();
});

it("abre el legajo desde Pendientes y muestra el seguimiento documental con adjuntos opcionales", async () => {
  permissions.add(HR_ACCESS.view);
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.startsWith("/api/hr/dashboard")) return response({people:[],notes:[],contracts:[],shifts:[],attendance:[],attendanceVisible:false,generatedAt:new Date().toISOString()});
    if (url === "/api/hr/backup-status") return response({ready:true,message:"Respaldo verificado"});
    if (url === "/api/hr/directory") return response({ users: [], links: {}, currentUserId: "usuario-prueba" });
    if (url === "/api/hr/pending") return response({ notes: [], documents: [{
      id: "doc", employeeId: employee.id, employee: "Ejemplo, Pat", task: "Documento sintético",
      state: "vencido", date: "2025-06-01", overdue: true,
    }] });
    if (url === "/api/hr/employees/" + employee.id) return response({
      ...employee, notes: [], history: [], links: [],
      documents: [{ id: "doc", data: { name: "Documento sintético" }, applicable: true, status: "vencido", history: [] }],
    });
    if (url.endsWith("/attachments")) return response([]);
    return response([employee]);
  }));
  const user = userEvent.setup();
  mount();
  await user.click(screen.getByRole("tab", {name:"Colaboradores"}));
  expect(await screen.findByRole("button", { name: "Ejemplo, Pat" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Nuevo colaborador" })).not.toBeInTheDocument();
  await user.click(screen.getByRole("tab", { name: "Pendientes" }));
  expect(await screen.findByText("Documento sintético")).toBeInTheDocument();
  expect(screen.getByText(/Vencido$/i, { selector: "td.font-medium" })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Ejemplo, Pat" }));
  await user.click(await screen.findByRole("tab", { name: "Documentación" }));
  expect(screen.getByRole("region", {name:"Archivos del legajo"})).toBeInTheDocument();
  expect(screen.getByText(/archivos opcionales/)).toBeInTheDocument();
  expect(screen.getByText("Documento sintético · vencido")).toBeInTheDocument();
});

it("da de alta con los campos mínimos y dirige al legajo creado", async () => {
  permissions.add(HR_ACCESS.view);
  permissions.add(HR_ACCESS.edit);
  const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
    if (url.startsWith("/api/hr/dashboard")) return response({people:[],notes:[],contracts:[],shifts:[],attendance:[],attendanceVisible:false,generatedAt:new Date().toISOString()});
    if (url === "/api/hr/backup-status") return response({ready:true,message:"Respaldo verificado"});
    if (url === "/api/hr/pending") return response({notes:[],documents:[]});
    if (url === "/api/hr/directory") return response({ users: [], links: {}, currentUserId: "usuario-prueba" });
    if (options?.method === "POST") return response(employee, 201);
    if (url.endsWith(employee.id)) return response({ ...employee, notes: [], documents: [], history: [], links: [] });
    return response([]);
  });
  vi.stubGlobal("fetch", fetchMock);
  const user = userEvent.setup();
  mount();
  await user.click(screen.getByRole("tab", {name:"Colaboradores"}));
  await user.click(await screen.findByRole("button", { name: "Nuevo colaborador" }));
  await user.type(screen.getByLabelText("Número de legajo"), "RR-001");
  await user.type(screen.getByLabelText("Nombre", { exact: true }), "Pat");
  await user.type(screen.getByLabelText("Apellido"), "Ejemplo");
  await user.selectOptions(screen.getAllByLabelText("Sector")[1], "Spa");
  const save = screen.getByRole("button", { name: "Guardar legajo" });
  const form = (save as HTMLButtonElement).form!;
  expect(Array.from(form.querySelectorAll(":invalid"), field => field.getAttribute("name"))).toEqual([]);
  expect(save).toBeEnabled();
  fireEvent.submit(form);
  await waitFor(() => expect(fetchMock.mock.calls.map(([url, options]) => [url, options?.method])).toContainEqual(["/api/hr/employees", "POST"]));
  expect(screen.queryByRole("alert")?.textContent).toBeUndefined();
  await waitFor(() => expect(window.location.search).toBe("?legajo=" + employee.id));
  expect(await screen.findByRole("heading", { name: "Ejemplo, Pat" })).toBeInTheDocument();
  const request = fetchMock.mock.calls.find(([, options]) => options?.method === "POST");
  expect(JSON.parse(String(request?.[1]?.body))).toMatchObject({
    fileNumber: "RR-001", firstName: "Pat", lastName: "Ejemplo", sector: "Spa", hiredOn: null,
  });
});
