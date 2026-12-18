import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { ClosedCorrectionCompanySearch } from "./closed-correction-company-search";

let client: QueryClient;
afterEach(() => { cleanup(); client?.clear(); vi.unstubAllGlobals(); });
function mount() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onSelect = vi.fn();
  render(<QueryClientProvider client={client}><ClosedCorrectionCompanySearch disabled={false} onSelect={onSelect} /></QueryClientProvider>);
  return { user: userEvent.setup(), onSelect };
}
it("does not display cached results for a different search or after clearing the input", async () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify([{ id: "old", razonSocial: "Resultado anterior", cuilCuit: "30700000001" }])));
  vi.stubGlobal("fetch", fetchMock);
  const { user, onSelect } = mount();
  const input = screen.getByLabelText("Buscar empresa para la nueva factura");
  await user.type(input, "E");
  expect(fetchMock).not.toHaveBeenCalled();
  await user.type(input, "mpresa");
  await screen.findByRole("button", { name: /Resultado anterior/ });
  // A slow response for the next term must not leave the previous company selectable.
  fetchMock.mockImplementation(() => new Promise(() => {}));
  await user.type(input, " nueva");
  expect(screen.queryByRole("button", { name: /Resultado anterior/ })).not.toBeInTheDocument();
  await user.clear(input);
  expect(screen.queryByRole("list", { name: "Empresas encontradas" })).not.toBeInTheDocument();
  expect(onSelect).not.toHaveBeenCalled();
});
it("shows a lookup error without treating an unauthorized response as an empty company list", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 })));
  const { user, onSelect } = mount();
  await user.type(screen.getByLabelText("Buscar empresa para la nueva factura"), "Empresa");
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("No se pudieron buscar las empresas"));
  expect(screen.queryByText("No se encontraron empresas.")).not.toBeInTheDocument();
  expect(onSelect).not.toHaveBeenCalled();
});
