import { beforeEach, describe, expect, it, vi } from "vitest";
import React from 'react';
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const { api, detail, checkout } = vi.hoisted(() => ({ api: vi.fn(), detail: vi.fn(), checkout: vi.fn() }));
vi.mock("@/pages/reservations", async () => ({
  ...(await vi.importActual("@/pages/reservations")),
  ReservationDetailDialog: (props: any) => {
    detail(props);
    return (
      <section aria-label="Detalle compartido">
        <button onClick={props.onEdit}>Editar datos</button>
        {props.allowCancel && <button onClick={() => { props.onOpenChange(false); props.onCancel(); }}>Anular Reserva</button>}
        {props.operationalActions({ onCheckout: checkout })}
      </section>
    );
  },
}));
vi.mock("@/components/PrefacturaDialog", () => ({
  PrefacturaDialog: ({ open }: any) =>
    open ? <p>Prefactura de checkout</p> : null,
}));
vi.mock("@/App", () => ({
  useAuth: () => ({ user: { id: "u", username: "Recepción", role: "admin" } }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/lib/queryClient", async () => ({
  ...(await vi.importActual("@/lib/queryClient")),
  apiRequest: api,
}));
vi.mock("@/lib/utils", async () => ({
  ...(await vi.importActual("@/lib/utils")),
  getLocalToday: () => "2026-10-27",
}));
import { ReservationDetailModal } from "./planning-reservation-detail";
import { queryClient as sharedQueryClient } from '@/lib/queryClient';

let reservation: any;
function mount(onEdit = vi.fn()) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ReservationDetailModal
        open
        reservationId="r"
        onOpenChange={vi.fn()}
        onNavigate={vi.fn()}
        onEdit={onEdit}
      />
    </QueryClientProvider>,
  );
}
describe("Planning uses the shared detail and preserves operational actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    reservation = {
      id: "r",
      status: "confirmed",
      checkInDate: "2026-10-27",
      checkOutDate: "2026-10-28",
      room: { status: "available", roomNumber: "303" },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify(reservation), {
            headers: { "Content-Type": "application/json" },
          }),
      ),
    );
    api.mockResolvedValue(new Response("{}"));
  });
  it("delegates editing to the existing reservation form", async () => {
    const edit = vi.fn();
    mount(edit);
    await userEvent.click(
      await screen.findByRole("button", { name: "Editar datos" }),
    );
    expect(edit).toHaveBeenCalledWith(reservation);
    expect(detail.mock.lastCall?.[0].allowCancel).toBe(true);
    expect(api).not.toHaveBeenCalled();
  });
  it("requires confirmation before checking into a dirty room", async () => {
    reservation.room.status = "dirty";
    mount();
    await userEvent.click(await screen.findByTestId("button-checkin-quick"));
    expect(
      await screen.findByText("Habitación no disponible"),
    ).toBeInTheDocument();
    expect(api).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByTestId("button-confirm-dirty-checkin-planning"),
    );
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        "POST",
        "/api/reservations/r/check-in",
        {},
      ),
    );
  });
  it("preserves the mandatory reason for retroactive check-in", async () => {
    reservation.checkInDate = "2026-10-26";
    api.mockRejectedValueOnce(
      new Error('409: {"error":"CHECK_IN_RETROACTIVO"}'),
    );
    mount();
    await userEvent.click(await screen.findByTestId("button-checkin-quick"));
    const confirm = await screen.findByTestId(
      "button-confirm-retro-checkin-planning",
    );
    expect(confirm).toBeDisabled();
    await userEvent.type(
      screen.getByTestId("input-retro-motivo-planning"),
      "Llegada registrada tarde",
    );
    await userEvent.click(confirm);
    await waitFor(() =>
      expect(api).toHaveBeenLastCalledWith(
        "POST",
        "/api/reservations/r/check-in",
        { motivo: "Llegada registrada tarde" },
      ),
    );
  });
  it("delegates checkout to the shared detail and permits reasoned cancellation for an occupied stay", async () => {
    reservation.status = "checked_in";
    mount();
    await userEvent.click(await screen.findByTestId("button-checkout-quick"));
    expect(checkout).toHaveBeenCalledTimes(1);
    expect(detail.mock.lastCall?.[0].allowCancel).toBe(true);
    expect(api).not.toHaveBeenCalled();
  });
  it('allows checkout of an occupied stay even when its contracted departure is several days away',async()=>{
    reservation.status='checked_in';reservation.checkOutDate='2099-12-31';mount();
    await userEvent.click(await screen.findByTestId('button-checkout-quick'));
    expect(checkout).toHaveBeenCalledTimes(1);expect(api).not.toHaveBeenCalled();
  });
  it.each(['pending','confirmed','checked_in'])('requires a written reason before cancelling %s from Planning', async status => {
    reservation.status = status;
    mount();
    await userEvent.click(await screen.findByRole('button', { name: 'Anular Reserva' }));
    const confirm = await screen.findByTestId('button-confirm-cancel');
    expect(confirm).toBeDisabled();
    expect(api).not.toHaveBeenCalled();
    await userEvent.type(screen.getByTestId('input-cancel-reason'), 'Registro duplicado por recepción');
    await userEvent.click(confirm);
    await waitFor(() => expect(api).toHaveBeenCalledWith('POST', '/api/reservations/r/cancel', expect.objectContaining({ reason: 'Registro duplicado por recepción' })));
  });
  it('keeps the native web cancellation dialog open after closing the shared detail and refreshes motor data', async () => {
    reservation.status = 'pending'; reservation.source = 'web';
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidation = vi.spyOn(sharedQueryClient, 'invalidateQueries');
    function Parent() {
      const [open, setOpen] = React.useState(true);
      return <ReservationDetailModal open={open} reservationId="r" onOpenChange={setOpen} onNavigate={vi.fn()} />;
    }
    render(<QueryClientProvider client={client}><Parent /></QueryClientProvider>);
    await userEvent.click(await screen.findByRole('button', { name: 'Anular Reserva' }));
    await userEvent.type(await screen.findByTestId('input-cancel-reason'), 'Cancelación de prueba');
    await userEvent.click(screen.getByTestId('button-confirm-cancel'));
    await waitFor(() => expect(api).toHaveBeenCalledWith('POST', '/api/reservations/r/cancel', expect.objectContaining({ reason: 'Cancelación de prueba' })));
    await waitFor(() => expect(invalidation.mock.calls.some(([options]) => options?.predicate?.({ queryKey: ['/api/admin/booking-engine/inbox', { view: 'all' }] } as any))).toBe(true));
  });
  it.each(['cancelled','checked_out'])('does not offer cancellation for %s', async status => {
    reservation.status = status; mount();
    await screen.findByRole('button', { name: 'Editar datos' });
    expect(detail.mock.lastCall?.[0].allowCancel).toBe(false);
    expect(screen.queryByRole('button', { name: 'Anular Reserva' })).not.toBeInTheDocument();
  });

});
