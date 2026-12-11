import { QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { queryClient } from "@/lib/queryClient";
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/App", () => ({
  useAuth: () => ({ user: { role: "reception" }, hasPermission: () => true }),
}));
import { PrefacturaDialog } from "./PrefacturaDialog";
const reservation = {
  id: "parking-source",
  status: "checked_in",
  reservationCode: "PARKING",
  checkInDate: "2026-12-11",
  checkOutDate: "2026-12-13",
  nights: 2,
  totalRoomAmount: "242200.00",
  guest: { firstName: "Cliente", lastName: "Sintético" },
  room: { id: "room-source", roomNumber: "404" },
};
let posts: any[], failOnce: boolean;
const charge = {
  id: "parking-charge",
  description: "Cochera (x2)",
  amount: "15000.00",
  category: "otros",
  date: "2026-12-11",
  status: "active",
};
const json = (body: any, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
beforeEach(() => {
  queryClient.clear();
  sessionStorage.clear();
  posts = [];
  failOnce = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: any, init?: RequestInit) => {
      const path = String(input);
      if (init?.method === "POST") {
        posts.push({ path, body: JSON.parse(String(init.body)) });
        if (failOnce) {
          failOnce = false;
          throw new Error("Respuesta perdida");
        }
        const body = posts.at(-1).body;
        return json({
          success: true,
          amount: (
            body.sources.reduce(
              (sum: number, s: any) => sum + s.amountCents,
              0,
            ) / 100
          ).toFixed(2),
          chargesTransferred: body.sources.length,
          targetReservationId: body.targetReservationId,
          accommodationTransferred: false,
        });
      }
      if (path.endsWith("/folio"))
        return json({
          guestName: "Cliente Sintético",
          roomNumber: "404",
          roomTotal: 242200,
          nights: 2,
          charges: [charge],
          accommodationNights: [
            {
              id: "accommodation:2026-12-11",
              date: "2026-12-11",
              amount: 121100,
            },
            {
              id: "accommodation:2026-12-12",
              date: "2026-12-12",
              amount: 121100,
            },
          ],
          payments: [
            {
              id: "historical",
              amount: "242200.00",
              method: "transferencia",
              status: "active",
              invoiceRef: JSON.stringify({ id: 51 }),
            },
          ],
          totalPayments: 242200,
          totalCharges: 15000,
          grandTotal: 257200,
          balance: 15000,
        });
      if (path.endsWith("/invoices"))
        return json([
          {
            id: 51,
            tipo_comprobante: "FA",
            estado: "emitida",
            monto_total: "242200.00",
            source_charge_ids: ["accommodation"],
            source_charge_amounts: { accommodation: 242200 },
          },
        ]);
      if (path.endsWith("/transfer-remaining"))
        return json({
          accommodation: 242200,
          charges: { "parking-charge": 15000 },
        });
      if (path === "/api/reservations")
        return json([
          reservation,
          {
            id: "parking-target",
            status: "checked_in",
            room: { roomNumber: "405" },
            guest: { firstName: "Otro", lastName: "Cliente" },
          },
        ]);
      if (path === "/api/reservations/parking-source") return json(reservation);
      if (path.endsWith("/billing/config"))
        return json({ puntoVenta: 5, arcaAmbiente: "ficticio" });
      if (path.endsWith("/pending-operation")) return json({ pending: null });
      return json([]);
    }),
  );
});
afterEach(() => {
  cleanup();
  queryClient.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});
async function open() {
  render(
    <QueryClientProvider client={queryClient}>
      <PrefacturaDialog
        open
        onClose={vi.fn()}
        reservationId={reservation.id}
        reservation={reservation as any}
        mode="checkout"
      />
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: /Cargos de la habitación/ }),
  );
  await screen.findByText("Cochera · unidad 1 de 2");
  return user;
}
async function transfer(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    screen.getByRole("button", { name: "Transferir a otra hab." }),
  );
  const dialog = screen.getByRole("dialog", {
    name: "Transferir a otra habitación",
  });
  await user.click(within(dialog).getByRole("combobox"));
  await user.click(await screen.findByRole("option", { name: /Hab\. 405/ }));
  return dialog;
}
it("mantiene las dos cocheras y excluye el alojamiento ya facturado del diálogo y del envío", async () => {
  const user = await open(),
    dialog = await transfer(user);
  expect(
    within(dialog).getByText("Cochera · unidad 1 de 2"),
  ).toBeInTheDocument();
  expect(
    within(dialog).getByText("Cochera · unidad 2 de 2"),
  ).toBeInTheDocument();
  expect(within(dialog).queryByText(/Alojamiento Hab/)).not.toBeInTheDocument();
  expect(within(dialog).queryByRole("checkbox")).not.toBeInTheDocument();
  await user.click(
    within(dialog).getByRole("button", {
      name: "Transferir cargos seleccionados",
    }),
  );
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toMatchObject({
    path: "/api/reservations/parking-source/transfer-selected-charges",
    body: {
      targetReservationId: "parking-target",
      sources: [
        { id: "charge-unit:parking-charge:1", amountCents: 750000 },
        { id: "charge-unit:parking-charge:2", amountCents: 750000 },
      ],
    },
  });
  expect(posts[0].body).not.toHaveProperty("includeAccommodation");
  expect(posts[0].body).not.toHaveProperty("paymentIds");
});
it("seleccionar una sola cochera transfiere sólo esa unidad por 7500", async () => {
  const user = await open();
  const row = screen.getByText("Cochera · unidad 2 de 2").closest("tr")!;
  await user.click(within(row).getByRole("checkbox"));
  const dialog = await transfer(user);
  expect(
    within(dialog).queryByText("Cochera · unidad 2 de 2"),
  ).not.toBeInTheDocument();
  await user.click(
    within(dialog).getByRole("button", {
      name: "Transferir cargos seleccionados",
    }),
  );
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0].body.sources).toEqual([
    { id: "charge-unit:parking-charge:1", amountCents: 750000 },
  ]);
});
it("un refresco de Prefactura conserva el destino y la selección confirmados", async () => {
  const user = await open(),
    dialog = await transfer(user);
  await queryClient.invalidateQueries({
    queryKey: ["/api/reservations", "parking-source", "folio"],
  });
  expect(within(dialog).getByRole("combobox")).toHaveTextContent("405");
  expect(within(dialog).getAllByRole("listitem")).toHaveLength(2);
});
it("un reintento tras perder la respuesta conserva el mismo identificador y los mismos cargos", async () => {
  const user = await open(),
    dialog = await transfer(user);
  failOnce = true;
  await user.click(
    within(dialog).getByRole("button", {
      name: "Transferir cargos seleccionados",
    }),
  );
  await within(dialog).findByRole("alert");
  await user.click(
    within(dialog).getByRole("button", { name: "Reintentar transferencia" }),
  );
  await waitFor(() => expect(posts).toHaveLength(2));
  expect(posts[1]).toEqual(posts[0]);
});
