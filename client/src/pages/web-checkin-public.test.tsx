import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import WebCheckinPublicPage from "./web-checkin-public";

vi.mock("wouter", () => ({ useRoute: () => [true, { token: "synthetic-token" }] }));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const guest = { firstName: "Ana", lastName: "Prueba", documentNumber: "12345678", dateOfBirth: "1991-05-03", vehicle: { plate: "AA123BB", brand: "Toyota", model: "Yaris", color: "Azul" } };
function mount(submit = (body: any) => Response.json({ success: true })) {
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => init?.method === "POST" ? submit(JSON.parse(String(init.body))) : Response.json({ guest, webCheckin: {}, terms: { version: 1, text: "Prueba" }, existingCompanions: [] }));
  vi.stubGlobal("fetch", fetcher);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><WebCheckinPublicPage /></QueryClientProvider>);
  return fetcher;
}

it("prefills guest data and prevents a future birthday or vehicle without a plate", async () => {
  mount();
  expect(await screen.findByDisplayValue("1991-05-03")).toBeInTheDocument();
  expect(screen.getByLabelText("Patente")).toHaveValue("AA123BB");
  fireEvent.change(screen.getByTestId("input-wc-birthdate"), { target: { value: "2999-01-01" } });
  expect(screen.getByTestId("button-wc-next")).toBeDisabled();
  fireEvent.change(screen.getByTestId("input-wc-birthdate"), { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("Patente"), { target: { value: "" } });
  expect(screen.getByRole("alert")).toHaveTextContent("Completá la patente");
  for (const label of ["Marca", "Modelo", "Color"]) fireEvent.change(screen.getByLabelText(label), { target: { value: "" } });
  expect(screen.getByTestId("button-wc-next")).toBeEnabled();
});

it("keeps the declared birthday and car when terms change and resubmits the new consent", async () => {
  const submit = vi.fn().mockImplementationOnce(() => Response.json({ code: "web_checkin_terms_changed", terms: { version: 2, text: "Nueva versión" }, error: "Reaceptar términos" }, { status: 409 })).mockImplementationOnce(() => Response.json({ success: true }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn(), fillRect: vi.fn(), scale: vi.fn() } as any);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,cHJ1ZWJh");
  mount(submit);
  await screen.findByDisplayValue("1991-05-03");
  fireEvent.change(screen.getByTestId("input-wc-birthdate"), { target: { value: "1992-08-04" } });
  fireEvent.change(screen.getByLabelText("Patente"), { target: { value: "NEW123" } });
  for (let index=0; index<3; index++) fireEvent.click(screen.getByTestId("button-wc-next"));
  fireEvent.mouseDown(screen.getByTestId("canvas-signature"), { clientX: 5, clientY: 5 });
  fireEvent.mouseUp(screen.getByTestId("canvas-signature"));
  fireEvent.click(screen.getByTestId("button-wc-next"));
  fireEvent.click(screen.getByTestId("checkbox-terms"));
  fireEvent.click(screen.getByTestId("button-wc-next"));
  await waitFor(() => expect(screen.getByTestId("text-terms-content")).toHaveTextContent("Nueva versión"));
  expect(screen.getByTestId("checkbox-terms")).not.toBeChecked();
  fireEvent.click(screen.getByTestId("checkbox-terms"));
  fireEvent.click(screen.getByTestId("button-wc-next"));
  await screen.findByText("¡Pre-Ingreso completado!");
  expect(submit).toHaveBeenCalledTimes(2);
  for (const [body] of submit.mock.calls) expect(body).toMatchObject({ dateOfBirth: "1992-08-04", vehicle: { plate: "NEW123", brand: "Toyota" }, signatureImage: "data:image/png;base64,cHJ1ZWJh" });
  expect(submit.mock.calls[1][0].termsVersion).toBe(2);
});
