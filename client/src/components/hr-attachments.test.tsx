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
import { HrAttachments } from "./hr-attachments";
const auth = vi.hoisted(() => ({ id: "rrhh-one" }));
vi.mock("@/App", () => ({ useAuth: () => ({ user: auth }) }));
const row = {
  id: "file-one",
  name: "Certificado.pdf",
  contentType: "application/pdf",
  byteSize: 123,
  sha256: "a".repeat(64),
  confidential: true,
  submissionId: null,
  noteId: null,
  createdAt: "2026-11-30T15:00:00Z",
  createdBy: "RRHH",
  retiredAt: null,
  retireReason: null,
};
function mount(props: any = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <HrAttachments
        employeeId="employee-one"
        edit
        confidential
        busy={false}
        targets={[]}
        {...props}
      />
    </QueryClientProvider>,
  );
  return { client, ...view };
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  auth.id = "rrhh-one";
});
it("consulta archivos sin habilitar carga para un rol de lectura", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json([row])),
  );
  mount({ edit: false });
  expect(await screen.findByText(row.name)).toBeInTheDocument();
  expect(screen.queryByLabelText("Archivo")).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Descargar " + row.name }),
  ).toBeInTheDocument();
});
it("conserva el archivo y el mismo identificador tras una respuesta perdida; no reenvía automáticamente", async () => {
  const writes: any[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: any, init: any) => {
      if (init?.method === "POST") {
        writes.push({
          metadata: JSON.parse(
            decodeURIComponent(init.headers["X-HR-Attachment"]),
          ),
          file: init.body,
        });
        if (writes.length === 1)
          return Response.json(
            { message: "Respuesta perdida" },
            { status: 503 },
          );
        return Response.json({ id: row.id }, { status: 201 });
      }
      return Response.json([]);
    }),
  );
  const user = userEvent.setup();
  mount();
  await screen.findByText(/Sin archivos visibles/);
  const file = new File(["%PDF-1.4\n%%EOF"], "Certificado.pdf", {
    type: "application/pdf",
  });
  await user.upload(screen.getByLabelText("Archivo"), file);
  fireEvent.submit(
    screen.getByRole("button", { name: "Adjuntar archivo" }).closest("form")!,
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Respuesta perdida",
  );
  expect(writes).toHaveLength(1);
  expect(
    (screen.getByLabelText("Archivo") as HTMLInputElement).files?.[0],
  ).toBe(file);
  fireEvent.submit(
    screen.getByRole("button", { name: "Adjuntar archivo" }).closest("form")!,
  );
  await screen.findByText("Archivo guardado en el legajo");
  expect(writes).toHaveLength(2);
  expect(writes[0].metadata.requestId).toBe(writes[1].metadata.requestId);
  expect(writes[0].metadata.confidential).toBe(true);
  expect(writes[0].file).toBe(file);
  expect(localStorage.length).toBe(0);
});
it("mantiene reservada una vinculación confidencial y permite el camino general explícito", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json([])),
  );
  const user = userEvent.setup();
  mount({
    confidential: false,
    targets: [
      { id: "note", kind: "note", label: "Certificado", confidential: true },
    ],
  });
  await screen.findByText(/Sin archivos visibles/);
  await user.upload(
    screen.getByLabelText("Archivo"),
    new File(["pdf"], "file.pdf", { type: "application/pdf" }),
  );
  expect(
    screen.getByRole("button", { name: "Adjuntar archivo" }),
  ).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox"));
  expect(
    screen.getByRole("button", { name: "Adjuntar archivo" }),
  ).toBeEnabled();
  await user.selectOptions(
    screen.getByLabelText("Vinculación (opcional)"),
    "note:note",
  );
  expect(screen.getByRole("checkbox")).toBeChecked();
  expect(screen.getByRole("checkbox")).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Adjuntar archivo" }),
  ).toBeDisabled();
});
it("retira la lista en pantalla si se pierde el acceso, sin ofrecer datos de la caché", async () => {
  let rejected = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      rejected
        ? Response.json({ message: "Sin acceso" }, { status: 403 })
        : Response.json([row]),
    ),
  );
  const { client } = mount();
  await screen.findByText(row.name);
  rejected = true;
  await client.invalidateQueries({ queryKey: ["hr"] });
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "No se pudieron consultar",
  );
  expect(screen.queryByText(row.name)).not.toBeInTheDocument();
});
it("archiva con motivo y conserva la entrada histórica", async () => {
  const writes: any[] = [];
  let archived = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: any, init: any) => {
      if (init?.method === "POST") {
        writes.push(JSON.parse(init.body));
        archived = true;
        return new Response(null, { status: 204 });
      }
      return Response.json([
        {
          ...row,
          retiredAt: archived ? "2026-12-01T16:00:00Z" : null,
          retireReason: archived ? "Documento reemplazado" : null,
        },
      ]);
    }),
  );
  const user = userEvent.setup();
  mount();
  await screen.findByText(row.name);
  await user.click(screen.getByText("Archivar archivo"));
  await user.type(
    screen.getByLabelText("Motivo de archivo"),
    "Documento reemplazado",
  );
  fireEvent.submit(
    screen
      .getByRole("button", { name: "Archivar y conservar historial" })
      .closest("form")!,
  );
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Descargar " + row.name }),
    ).not.toBeInTheDocument(),
  );
  expect(screen.getByText(row.name)).toBeInTheDocument();
  expect(writes).toEqual([{ reason: "Documento reemplazado" }]);
});

it("respeta la verificación de sesión existente antes de enviar archivos", async () => {
  const { holdSessionWrites } = await import("@/lib/session-write-guard");
  const owner = Symbol("synthetic-session");
  const writes: any[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: any, init: any) => {
      if (init?.method === "POST") writes.push(init);
      return Response.json([]);
    }),
  );
  const user = userEvent.setup();
  mount();
  await screen.findByText(/Sin archivos visibles/);
  await user.upload(
    screen.getByLabelText("Archivo"),
    new File(["pdf"], "file.pdf", { type: "application/pdf" }),
  );
  holdSessionWrites(owner, true);
  try {
    fireEvent.submit(
      screen.getByRole("button", { name: "Adjuntar archivo" }).closest("form")!,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Estamos verificando",
    );
    expect(writes).toHaveLength(0);
  } finally {
    holdSessionWrites(owner, false);
  }
});

it("vuelve a consultar al perder el permiso confidencial y no reutiliza los nombres reservados", async () => {
  let restricted = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(restricted ? [] : [row])),
  );
  const client = new QueryClient();
  const component = (confidential: boolean) => (
    <QueryClientProvider client={client}>
      <HrAttachments
        employeeId="employee-one"
        edit
        confidential={confidential}
        busy={false}
        targets={[]}
      />
    </QueryClientProvider>
  );
  const view = render(component(true));
  await screen.findByText(row.name);
  restricted = true;
  view.rerender(component(false));
  expect(screen.queryByText(row.name)).not.toBeInTheDocument();
  await screen.findByText(/Sin archivos visibles/);
});
