import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { HR_ACCESS } from "@shared/hr";
import HrPage from "./rrhh";
vi.mock("@/App", () => ({
  useAuth: () => ({
    user: { id: "review-user" },
    hasPermission: (key: string) =>
      [HR_ACCESS.view, HR_ACCESS.edit].includes(key as any),
  }),
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
async function editing() {
  const id = "48a9a230-07e0-4b0b-a17e-f0ae67ab6fee";
  const remote = { version: 0, status: 200, backupReady: true };
  const person = () => ({
    id,
    version: remote.version,
    fileNumber: "REVIEW-001",
    sector: "Recepción",
    effectiveOn: "2025-01-01",
    endedOn: null,
    data: {
      firstName: "Persona",
      lastName: "Sintética",
      position: "Recepcionista",
      category: remote.version ? "Categoría actualizada" : "Categoría original",
    },
    notes: [],
    documents: [],
    history: [],
    links: [],
  });
  const fetch = vi.fn(async (url: string, options?: RequestInit) => {
    if (url === "/api/hr/backup-status")
      return Response.json({
        ready: remote.backupReady,
        message: remote.backupReady
          ? "Respaldo verificado"
          : "Modo consulta: falta respaldo",
      });
    if (url === "/api/hr/directory")
      return Response.json({
        users: [],
        links: {},
        currentUserId: "review-user",
      });
    if (options?.method === "PUT") return Response.json(person());
    return Response.json(
      remote.status === 200
        ? person()
        : { message: "No se pudo actualizar el legajo" },
      { status: remote.status },
    );
  });
  vi.stubGlobal("fetch", fetch);
  window.history.replaceState(null, "", "/rrhh?legajo=" + id);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={client}>
      <HrPage />
    </QueryClientProvider>,
  );
  await user.click(
    await screen.findByRole("button", { name: "Editar legajo" }),
  );
  const input = screen.getByLabelText("Puesto");
  await user.clear(input);
  await user.type(input, "Supervisor de recepción");
  return {
    client,
    user,
    remote,
    input,
    fetch,
    refresh: () =>
      act(async () => {
        await client.refetchQueries({
          queryKey: ["hr", "/employees/" + id],
          exact: true,
        });
      }),
  };
}
it("conserva el borrador y la versión original ante otra edición; avisa el conflicto sin sobrescribir", async () => {
  const { remote, refresh, input, user, fetch } = await editing();
  remote.version = 1;
  await refresh();
  await screen.findByText(/Otra persona actualizó este legajo/);
  expect(screen.getByLabelText("Puesto")).toBe(input);
  expect(input).toHaveValue("Supervisor de recepción");
  expect(screen.getByRole("button", { name: "Guardar legajo" })).toBeDisabled();
  expect(
    fetch.mock.calls.some(([, options]) => options?.method === "PUT"),
  ).toBe(false);
  await user.click(screen.getByRole("button", { name: "Cancelar edición" }));
  await user.click(screen.getByRole("button", { name: "Editar legajo" }));
  expect(screen.getByLabelText("Categoría")).toHaveValue(
    "Categoría actualizada",
  );
});
it("conserva el formulario ante una falla temporal y permite guardar al recuperar la consulta", async () => {
  const { remote, refresh, input, user, fetch } = await editing();
  remote.status = 503;
  await refresh();
  await screen.findByText(/Tu borrador se conserva/);
  expect(input).toBeInTheDocument();
  expect(input).toHaveValue("Supervisor de recepción");
  expect(screen.getByRole("button", { name: "Guardar legajo" })).toBeDisabled();
  remote.status = 200;
  await refresh();
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Guardar legajo" }),
    ).toBeEnabled(),
  );
  expect(screen.getByLabelText("Puesto")).toBe(input);
  const form = (
    screen.getByRole("button", { name: "Guardar legajo" }) as HTMLButtonElement
  ).form!;
  expect(
    Array.from(form.querySelectorAll(":invalid"), (field) =>
      field.getAttribute("name"),
    ),
  ).toEqual([]);
  fireEvent.submit(form);
  await waitFor(() =>
    expect(
      screen.queryAllByRole("alert").map((node) => node.textContent),
    ).toEqual([]),
  );
  await waitFor(() =>
    expect(
      fetch.mock.calls.some(([, options]) => options?.method === "PUT"),
    ).toBe(true),
  );
  const request = fetch.mock.calls.find(
    ([, options]) => options?.method === "PUT",
  );
  expect(JSON.parse(String(request?.[1]?.body))).toMatchObject({
    position: "Supervisor de recepción",
    expectedVersion: 0,
  });
});
it("mantiene el borrador al consultar otra pestaña del legajo", async () => {
  const { user, input } = await editing();
  await user.click(screen.getByRole("tab", { name: "Historial" }));
  await user.click(screen.getByRole("tab", { name: "Datos" }));
  expect(screen.getByLabelText("Puesto")).toBe(input);
  expect(input).toHaveValue("Supervisor de recepción");
});
it.each([403, 404])(
  "retira los datos de la pantalla cuando el servidor deniega el legajo (%s)",
  async (status) => {
    const { remote, refresh } = await editing();
    remote.status = status;
    await refresh();
    await waitFor(() =>
      expect(screen.queryByLabelText("Puesto")).not.toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("heading", { name: "Sintética, Persona" }),
    ).not.toBeInTheDocument();
  },
);
it("sin respaldo verificado conserva el borrador pero impide guardar", async () => {
  const { client, remote, input } = await editing();
  remote.backupReady = false;
  await act(async () => {
    await client.refetchQueries({
      queryKey: ["hr", "/backup-status"],
      exact: true,
    });
  });
  await screen.findByText("Modo consulta: falta respaldo");
  expect(input).toHaveValue("Supervisor de recepción");
  expect(screen.getByRole("button", { name: "Guardar legajo" })).toBeDisabled();
});
