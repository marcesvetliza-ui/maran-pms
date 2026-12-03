import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { OperationalCheckoutConfirmation } from "./operational-checkout-confirmation";
const review = {
  reservationId: "room",
  status: "checked_in",
  scheduledDeparture: "2099-12-05",
  departureDate: "2099-12-01",
  earlyDeparture: true,
  balance: "167200.03",
  pendingFiscal: true,
  groupId: null,
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function mount(fetcher: any) {
  vi.stubGlobal("fetch", fetcher);
  const done = vi.fn(),
    release = vi.fn(),
    acquire = vi.fn(() => true);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const element = (id: string) => (
    <QueryClientProvider client={client}>
      <OperationalCheckoutConfirmation
        key={id}
        reservationId={id}
        onComplete={done}
        acquire={acquire}
        release={release}
      />
    </QueryClientProvider>
  );
  const view = render(element("room"));
  return { done, release, acquire, view, element };
}
it("warns about billed early departure, debt and fiscal work and sends only an explicit operational confirmation", async () => {
  const fetcher = vi.fn(async (_url: any, options?: RequestInit) =>
    Response.json(options?.method === "POST" ? { success: true } : review),
  );
  const f = mount(fetcher);
  const button = await screen.findByTestId("confirm-operational-checkout");
  await waitFor(() => expect(button).toBeEnabled());
  expect(screen.getByText(/Salida anticipada/)).toHaveTextContent(
    "Se conserva la noche o las noches contratadas",
  );
  expect(
    screen.getByText(/Quedan comprobantes o conciliaciones/),
  ).toBeInTheDocument();
  expect(
    fetcher.mock.calls.filter(([, o]) => o?.method === "POST"),
  ).toHaveLength(0);
  await userEvent.click(button);
  await waitFor(() => expect(f.done).toHaveBeenCalledOnce());
  const writes = fetcher.mock.calls.filter(([, o]) => o?.method === "POST");
  expect(writes).toHaveLength(1);
  expect(writes[0][0]).toBe("/api/reservations/room/operational-checkout");
  expect(JSON.parse(String(writes[0][1]?.body))).toEqual({
    operationId: expect.any(String),
    expectedBalance: "167200.03",
    expectedScheduledDeparture: "2099-12-05",
    acknowledgeBalance: true,
    acknowledgeEarlyDeparture: true,
  });
  expect(f.release).toHaveBeenCalledOnce();
});
it("retries a lost response with the same operation and unchanged confirmation", async () => {
  let first = true;
  const fetcher = vi.fn(async (_url: any, options?: RequestInit) => {
    if (options?.method === "POST") {
      if (first) {
        first = false;
        throw Error("Response lost");
      }
      return Response.json({ success: true, alreadyClosed: true });
    }
    return Response.json(review);
  });
  const f = mount(fetcher);
  const button = await screen.findByTestId("confirm-operational-checkout");
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
  await screen.findByText("Response lost");
  await userEvent.click(button);
  await waitFor(() => expect(f.done).toHaveBeenCalledOnce());
  const writes = fetcher.mock.calls.filter(([, o]) => o?.method === "POST");
  expect(writes).toHaveLength(2);
  expect(writes[0][1]?.body).toEqual(writes[1][1]?.body);
});
it("requires a fresh confirmation when the server reports the balance changed without applying anything", async () => {
  let changed = false;
  const fetcher = vi.fn(async (_url: any, options?: RequestInit) => {
    if (options?.method === "POST") {
      if (!changed) {
        changed = true;
        return Response.json(
          { error: "La cuenta cambió", notApplied: true },
          { status: 409 },
        );
      }
      return Response.json({ success: true });
    }
    return Response.json({
      ...review,
      balance: changed ? "200000.00" : review.balance,
    });
  });
  const f = mount(fetcher);
  const button = await screen.findByTestId("confirm-operational-checkout");
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
  await screen.findByText("La cuenta cambió");
  expect(f.done).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(screen.getByText("$200.000,00")).toBeInTheDocument(),
  );
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
  await waitFor(() => expect(f.done).toHaveBeenCalledOnce());
  const writes = fetcher.mock.calls
    .filter(([, o]) => o?.method === "POST")
    .map(([, o]) => JSON.parse(String(o?.body)));
  expect(writes[0].operationId).not.toBe(writes[1].operationId);
  expect(writes[1].expectedBalance).toBe("200000.00");
});
it("does not close a newly selected reservation when the first departure finishes late", async () => {
  let resolve: any;
  const fetcher = vi.fn(async (url: any, options?: RequestInit) => {
    if (options?.method === "POST")
      return new Promise<Response>((r) => {
        resolve = r;
      });
    return Response.json({
      ...review,
      reservationId: String(url).includes("/other/") ? "other" : "room",
    });
  });
  const f = mount(fetcher);
  const button = await screen.findByTestId("confirm-operational-checkout");
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
  await waitFor(() => expect(resolve).toBeTypeOf("function"));
  f.view.rerender(f.element("other"));
  resolve(Response.json({ success: true }));
  await waitFor(() => expect(f.release).toHaveBeenCalledOnce());
  expect(f.done).not.toHaveBeenCalled();
});
