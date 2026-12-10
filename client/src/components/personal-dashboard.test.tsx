import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
const auth = vi.hoisted(() => ({
  user: { id: "first", role: "spa" },
  grants: new Set(["sidebar:/", "sidebar:/spa"]),
}));
vi.mock("@/App", () => ({
  useAuth: () => ({
    user: auth.user,
    hasPermission: (key: string) => auth.grants.has(key),
  }),
}));
import {
  DashboardEditor,
  usePersonalDashboard,
  useDashboardCardQuery,
} from "./personal-dashboard";
let client: QueryClient;
afterEach(() => {
  cleanup();
  client?.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  auth.user = { id: "first", role: "spa" };
  auth.grants = new Set(["sidebar:/", "sidebar:/spa"]);
});
function Tile() {
  const q = useDashboardCardQuery<unknown[]>("spa", true);
  return <p>{q.isSuccess ? "Agenda lista" : "Cargando agenda"}</p>;
}
function Harness() {
  const p = usePersonalDashboard();
  return (
    <>
      <DashboardEditor personal={p} />
      {p.visible("spa") && <Tile />}
    </>
  );
}
function mount(saved: unknown, failSave = false) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const calls: { url: string; body?: any }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: any) => {
      const body = init?.body && JSON.parse(init.body);
      calls.push({ url, body });
      if (body)
        return failSave
          ? Response.json({}, { status: 503 })
          : Response.json(body);
      return Response.json(url.endsWith("/personal") ? saved : []);
    }),
  );
  const element = (
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>
  );
  const rendered = render(element);
  return {
    calls,
    rerender: () =>
      rendered.rerender(
        <QueryClientProvider client={client}>
          <Harness />
        </QueryClientProvider>,
      ),
  };
}
it("waits for preferences, loads no hidden card, and saves the user's choice before loading it", async () => {
  const { calls } = mount({
    version: 1,
    cards: [{ id: "spa", visible: false }],
  });
  const edit = await screen.findByRole("button", {
    name: "Personalizar mi dashboard",
  });
  await waitFor(() => expect(edit).toBeEnabled());
  expect(calls.filter((c) => c.url.includes("/data/"))).toEqual([]);
  fireEvent.click(edit);
  fireEvent.click(screen.getByRole("checkbox", { name: /Agenda de SPA/ }));
  fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
  expect(await screen.findByText("Agenda lista")).toBeInTheDocument();
  expect(calls.find((c) => c.body)?.body).toEqual({
    version: 1,
    cards: [{ id: "spa", visible: true }],
  });
  expect(
    calls.filter((c) => c.url.includes("/data/")).map((c) => c.url),
  ).toEqual(["/api/dashboard/personal/data/spa"]);
});
it("retains editor choices after a failed save and adapts immediately when access is revoked", async () => {
  const { rerender } = mount(
    { version: 1, cards: [{ id: "spa", visible: true }] },
    true,
  );
  expect(await screen.findByText("Agenda lista")).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Personalizar mi dashboard" }),
  );
  fireEvent.click(screen.getByRole("checkbox", { name: /Agenda de SPA/ }));
  fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Conservamos tus cambios",
  );
  expect(
    screen.getByRole("checkbox", { name: /Agenda de SPA/ }),
  ).not.toBeChecked();
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  auth.grants.delete("sidebar:/spa");
  rerender();
  expect(screen.queryByText("Agenda lista")).not.toBeInTheDocument();
});

it("lets the operator close a slow preference save and continue working", async () => {
  mount({ version: 1, cards: [{ id: "spa", visible: true }] });
  expect(await screen.findByText("Agenda lista")).toBeInTheDocument();
  const originalFetch = globalThis.fetch;
  let finish!: (response: Response) => void;
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: any) =>
      init?.method === "PUT"
        ? new Promise<Response>((resolve) => {
            finish = resolve;
          })
        : originalFetch(url, init),
    ),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Personalizar mi dashboard" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Seguir trabajando" }),
  );
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByText("Agenda lista")).toBeInTheDocument();
  // A pending write cannot open a second editor that its late result could discard.
  expect(
    screen.getByRole("button", { name: "Personalizar mi dashboard" }),
  ).toBeDisabled();
  finish(Response.json({ version: 1, cards: [{ id: "spa", visible: true }] }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Personalizar mi dashboard" }),
    ).toBeEnabled(),
  );
});

it("bounds a stalled save and retains the selection for retry", async () => {
  mount({ version: 1, cards: [{ id: "spa", visible: true }] });
  expect(await screen.findByText("Agenda lista")).toBeInTheDocument();
  vi.useFakeTimers();
  const originalFetch = globalThis.fetch;
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: any) =>
      init?.method === "PUT"
        ? new Promise<Response>((_resolve, reject) => {
            init.signal.addEventListener(
              "abort",
              () => reject(new DOMException("Aborted", "AbortError")),
              { once: true },
            );
          })
        : originalFetch(url, init),
    ),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Personalizar mi dashboard" }),
  );
  fireEvent.click(screen.getByRole("checkbox", { name: /Agenda de SPA/ }));
  fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(12_100);
  });
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Conservamos tus cambios",
  );
  expect(
    screen.getByRole("checkbox", { name: /Agenda de SPA/ }),
  ).not.toBeChecked();
  expect(screen.getByRole("button", { name: "Guardar" })).toBeEnabled();
});

it("saves the reordered and toggled cards together and keeps that order when reopened", async () => {
  auth.grants.add("sidebar:/restaurant");
  const { calls } = mount({
    version: 1,
    cards: [
      { id: "spa", visible: true },
      { id: "restaurant", visible: false },
    ],
  });
  const edit = await screen.findByRole("button", {
    name: "Personalizar mi dashboard",
  });
  await waitFor(() => expect(edit).toBeEnabled());
  fireEvent.click(edit);
  fireEvent.click(screen.getByRole("button", { name: "Bajar Agenda de SPA" }));
  fireEvent.click(
    screen.getByRole("checkbox", { name: /Reservas de Restaurant/ }),
  );
  expect(
    [...document.querySelectorAll("[data-dashboard-editor-card]")].map((el) =>
      el.getAttribute("data-dashboard-editor-card"),
    ),
  ).toEqual(["restaurant", "spa"]);
  fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(calls.filter((c) => c.body).map((c) => c.body)).toEqual([
    {
      version: 1,
      cards: [
        { id: "restaurant", visible: true },
        { id: "spa", visible: true },
      ],
    },
  ]);
  fireEvent.click(edit);
  expect(
    [...document.querySelectorAll("[data-dashboard-editor-card]")].map((el) =>
      el.getAttribute("data-dashboard-editor-card"),
    ),
  ).toEqual(["restaurant", "spa"]);
  expect(
    screen.getByRole("checkbox", { name: /Reservas de Restaurant/ }),
  ).toBeChecked();
});

it("supports keyboard ordering on the move handle, bounds its edges and discards cancelled changes", async () => {
  auth.grants.add("sidebar:/restaurant");
  const { calls } = mount({
    version: 1,
    cards: [
      { id: "spa", visible: true },
      { id: "restaurant", visible: false },
    ],
  });
  const edit = await screen.findByRole("button", {
    name: "Personalizar mi dashboard",
  });
  await waitFor(() => expect(edit).toBeEnabled());
  fireEvent.click(edit);
  const handle = screen.getByRole("button", {
    name: "Arrastrar Agenda de SPA",
  });
  fireEvent.keyDown(handle, { key: "ArrowUp" });
  fireEvent.keyDown(handle, { key: "ArrowDown" });
  fireEvent.keyDown(handle, { key: "ArrowDown" });
  expect(
    [...document.querySelectorAll("[data-dashboard-editor-card]")].map((el) =>
      el.getAttribute("data-dashboard-editor-card"),
    ),
  ).toEqual(["restaurant", "spa"]);
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  fireEvent.click(edit);
  expect(
    [...document.querySelectorAll("[data-dashboard-editor-card]")].map((el) =>
      el.getAttribute("data-dashboard-editor-card"),
    ),
  ).toEqual(["spa", "restaurant"]);
  expect(calls.filter((c) => c.body)).toHaveLength(0);
});
