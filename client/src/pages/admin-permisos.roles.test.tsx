import {
  render,
  screen,
  within,
  waitFor,
  cleanup,
  fireEvent,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, afterEach, it, expect, vi } from "vitest";
import AdminPermisosPage from "./admin-permisos";
import { queryClient } from "@/lib/queryClient";
const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/lib/queryClient", async () => {
  const a =
    await vi.importActual<typeof import("@/lib/queryClient")>(
      "@/lib/queryClient",
    );
  return { ...a, apiRequest: request };
});
beforeEach(() => {
  queryClient.clear();
  localStorage.clear();
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it("crea un rol con selección explícita, muestra su nombre y preserva los grants existentes", async () => {
  const state = {
    roles: ["admin", "reception", "custom_rrhh"],
    roleLabels: { custom_rrhh: "Responsable de Recursos Humanos" } as Record<
      string,
      string
    >,
    catalog: [
      {
        resourceKey: "sidebar:/rrhh",
        label: "Consultar legajos",
        section: "Recursos Humanos",
      },
      {
        resourceKey: "api:hr:edit",
        label: "Editar RRHH",
        section: "Recursos Humanos",
      },
    ],
    grants: [{ role: "reception", resourceKey: "sidebar:/rrhh" }],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(state)),
  );
  request.mockImplementation(async (method: string, url: string, body: any) => {
    if (url === "/api/admin/roles") {
      state.roles.push("custom_new");
      state.roleLabels.custom_new = body.name;
      return Response.json(
        { id: "custom_new", name: body.name },
        { status: 201 },
      );
    }
    return new Response(null, { status: 204 });
  });
  render(
    <QueryClientProvider client={queryClient}>
      <AdminPermisosPage />
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Nuevo rol" }),
  );
  await user.type(screen.getByLabelText("Nombre del rol"), "Equipo de apoyo");
  const form = screen
    .getByRole("button", { name: "Crear rol" })
    .closest("form")!;
  await user.click(within(form).getByText("Recursos Humanos", { exact: true }));
  fireEvent.click(within(form).getByLabelText("Consultar legajos"));
  expect(within(form).getByLabelText("Consultar legajos")).toBeChecked();
  fireEvent.submit(form);
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith("POST", "/api/admin/roles", {
      name: "Equipo de apoyo",
      resourceKeys: ["sidebar:/rrhh"],
    }),
  );
  await waitFor(() => expect(screen.getByLabelText("Mostrar rol")).toHaveValue("custom_new"));
  await user.click(screen.getByRole("button", {name:"Expandir todo"}));
  expect(screen.getByRole("columnheader", {name:"Equipo de apoyo"})).toBeInTheDocument();
  expect(state.grants).toEqual([
    { role: "reception", resourceKey: "sidebar:/rrhh" },
  ]);
  expect(
    request.mock.calls.some(([, url]) => String(url).endsWith("/grant")),
  ).toBe(false);
});
