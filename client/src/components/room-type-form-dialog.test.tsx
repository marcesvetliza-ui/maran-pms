import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RoomTypeFormDialog } from "./room-type-form-dialog";
import { queryClient } from "@/lib/queryClient";

const { request, toast } = vi.hoisted(() => ({ request: vi.fn(), toast: vi.fn() }));
vi.mock("@/lib/queryClient", async () => ({
  ...await vi.importActual<typeof import("@/lib/queryClient")>("@/lib/queryClient"),
  apiRequest: request,
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));

function setup() {
  const close = vi.fn();
  render(<QueryClientProvider client={queryClient}><RoomTypeFormDialog open onOpenChange={close} /></QueryClientProvider>);
  return { close, user: userEvent.setup() };
}

describe("initial room type configuration", () => {
  beforeEach(() => { vi.clearAllMocks(); queryClient.clear(); });

  it("refuses a capacity smaller than the base without sending a creation request", async () => {
    const { user } = setup();
    await user.type(screen.getByLabelText("Código"), "DOB");
    await user.type(screen.getByLabelText("Nombre del tipo"), "Doble Norte");
    fireEvent.change(screen.getByLabelText("Ocupación base"), { target: { value: "3" } });
    fireEvent.submit(screen.getByRole("button", { name: "Crear tipo de habitación" }).closest("form")!);
    expect(await screen.findByRole("alert")).toHaveTextContent("igual o mayor que la base");
    expect(request).not.toHaveBeenCalled();
  });

  it("keeps the entered data after a server rejection and closes only after a successful retry", async () => {
    request.mockRejectedValueOnce(new Error('403: {"error":"Tu cuenta no tiene permiso para esta acción."}'));
    request.mockResolvedValueOnce(new Response('{"id":"type-1"}', { status: 201 }));
    const { close, user } = setup();
    await user.type(screen.getByLabelText("Código"), " DOB ");
    await user.type(screen.getByLabelText("Nombre del tipo"), " Doble Norte ");
    fireEvent.click(screen.getByRole("button", { name: "Crear tipo de habitación" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Tu cuenta no tiene permiso");
    expect(screen.getByLabelText("Nombre del tipo")).toHaveValue(" Doble Norte ");
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Crear tipo de habitación" }));
    await waitFor(() => expect(close).toHaveBeenCalledWith(false));
    expect(request).toHaveBeenLastCalledWith("POST", "/api/room-types", {
      code: "DOB", name: "Doble Norte", description: null, baseOccupancy: 2, maxOccupancy: 2,
    });
  });

  it("does not send duplicate requests while a creation is pending", async () => {
    let finish!: (value: Response) => void;
    request.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
    const { close, user } = setup();
    await user.type(screen.getByLabelText("Código"), "DOB");
    await user.type(screen.getByLabelText("Nombre del tipo"), "Doble Norte");
    fireEvent.click(screen.getByRole("button", { name: "Crear tipo de habitación" }));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole("button", { name: "Guardando…" }));
    expect(request).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Guardando…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancelar" })).toBeDisabled();
    finish(new Response('{"id":"type-1"}', { status: 201 }));
    await waitFor(() => expect(close).toHaveBeenCalledWith(false));
  });
});
