import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const GROUP_ID = "group-payment-dialog-mode-ui-001";
const RESERVATION_ID = "reservation-payment-dialog-mode-ui-001";

const { apiRequestMock, navigateMock } = vi.hoisted(() => ({
  apiRequestMock: vi.fn(),
  navigateMock: vi.fn(),
}));

let creditAdvancePermitted = false;
vi.mock("@/App", () => ({ useAuth: () => ({ hasPermission: () => creditAdvancePermitted }) }));

let pendingFiscalCollections: any[] = [];
let groupFixtureForTest: any;
let masterFixtureForTest: any;
let invoiceFixtureForTest: any;

vi.mock("@/lib/queryClient", async () => {
  const actual = await vi.importActual<typeof import("@/lib/queryClient")>("@/lib/queryClient");
  return { ...actual, apiRequest: apiRequestMock };
});

vi.mock("wouter", async () => {
  const actual = await vi.importActual<typeof import("wouter")>("wouter");
  return {
    ...actual,
    useParams: () => ({ id: GROUP_ID }),
    useLocation: () => ["/groups/" + GROUP_ID, navigateMock],
  };
});

import GroupDetailPage, { calculateGroupCajaToday } from "./group-detail";
import { allocateBalanceCappedGroupRooms, resolveAutomaticGroupRoomAllocationMode } from "@shared/groupRoomAllocation";
import { queryClient } from "@/lib/queryClient";
import { Toaster } from "@/components/ui/toaster";

const GROUP_FIXTURE = {
  id: GROUP_ID,
  name: "Grupo Modos de Pago",
  groupCode: "GRP-MODES-001",
  status: "confirmed",
  color: null,
  checkInDate: "2026-08-20",
  checkOutDate: "2026-08-25",
  blocks: [],
  reservations: [{
    id: RESERVATION_ID,
    status: "checked_in",
    checkInDate: "2026-08-20",
    checkOutDate: "2026-08-25",
    roomId: "room-101",
    room: { id: "room-101", roomNumber: "101" },
    guestId: "guest-1",
    guest: { firstName: "Ana", lastName: "Gómez" },
  }],
  billingEntityType: null,
  billingEntityId: null,
  masterFolioConfig: "accommodation",
};

const FOLIO_FIXTURE = {
  group: GROUP_FIXTURE,
  groupCharges: [],
  groupChargesTotal: 0,
  reservations: [{
    reservationId: RESERVATION_ID,
    guestName: "Gómez Ana",
    roomNumber: "101",
    nights: 5,
    accommodationTotal: 125.5,
    extrasTotal: 0,
    paymentsTotal: 0,
    balance: 125.5,
  }],
  groupPayments: [],
  groupPaymentsTotal: 0,
  voidMovements: [],
  voidMovementsTotal: 0,
  totals: { accommodation: 125.5, groupCharges: 0, extras: 0, payments: 0, voids: 0, balance: 125.5 },
  billing: { sources: [], totals: { eligible: 0, invoiced: 0, available: 0 }, paymentDestinations: [] },
};

const MASTER_FOLIO_FIXTURE = {
  config: "accommodation",
  masterTotal: 125.5,
  masterAccommodation: 125.5,
  masterExtras: 0,
  groupChargesTotal: 0,
  masterPaid: 0,
  masterBalance: 125.5,
  rooms: [],
  groupCharges: [],
  groupPayments: [],
};

const INVOICE_SNAPSHOT_FIXTURE = {
  sources: [
    { id: "room:101:accommodation", destination: "Hab. 101", concept: "Alojamiento", available: 100 },
    { id: "room:102:accommodation", destination: "Hab. 102", concept: "Alojamiento", available: 260 },
  ],
  totals: { eligible: 360, invoiced: 0, available: 360 },
  financial: { nonFiscalAdvances: 60, operationalBalance: 300 },
};

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function renderPage() {
  return render(
    <QueryClientProvider client={queryClient}>
      <GroupDetailPage />
      <Toaster />
    </QueryClientProvider>,
  );
}

describe("Pago Grupal dialog entry-point modes", () => {
  it.each([false, true])("submits several retentions on a single payment method and keeps the covered total separate from net cash (retentionsOnly=%s)", async retentionsOnly => {
    const user = userEvent.setup(); renderPage();
    await user.click(await screen.findByTestId("tab-folio"));
    await user.click(await screen.findByTestId("button-master-payment"));
    await user.type(screen.getByTestId("input-group-entity-search"), "Empresa");
    await user.click(await screen.findByRole("button", { name: /Empresa Modo Anterior SA/i }));
    const amount = screen.getByTestId("input-group-payment-amount-0");
    await user.clear(amount); await user.type(amount, retentionsOnly ? "0" : "100");
    await user.type(screen.getByTestId("input-group-payment-reference-0"), "Transferencia con retenciones");
    for (const [index, label, value] of [[0, "Ganancias", retentionsOnly ? "110" : "10"], [1, "SUSS", "5"], [2, "Otros", "10.5"]] as const) {
      await user.click(screen.getByTestId("button-group-add-retencion-0"));
      expect(screen.getByTestId("button-confirm-group-payment")).toBeDisabled();
      await user.click(screen.getByRole("combobox", { name: `Tipo de retención ${index + 1} del medio 1` }));
      await user.click(screen.getByRole("option", { name: `Retención ${label}` }));
      await user.type(screen.getByLabelText(`Monto de retención ${index + 1} del medio 1`), value);
    }
    await user.click(screen.getByTestId("button-confirm-group-payment"));
    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledWith("POST", `/api/groups/${GROUP_ID}/master-payment`, expect.objectContaining({
      paymentRows: [{ method: "cash", amount: retentionsOnly ? "0" : "100", reference: "Transferencia con retenciones", retention: { tipo: "varias", monto: retentionsOnly ? 125.5 : 25.5, detalle: [{ tipo: "ganancias", monto: retentionsOnly ? 110 : 10 }, { tipo: "suss", monto: 5 }, { tipo: "otros", monto: 10.5 }] } }],
    })));
  });
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient.clear();
    sessionStorage.clear();
    pendingFiscalCollections = [];
    creditAdvancePermitted = false;
    groupFixtureForTest = GROUP_FIXTURE;
    masterFixtureForTest = MASTER_FOLIO_FIXTURE;
    invoiceFixtureForTest = INVOICE_SNAPSHOT_FIXTURE;

    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/reservation-edit-permission")) return jsonResponse({ canEdit: true });
      if (url.endsWith(`/api/reservations/${RESERVATION_ID}/nightly-pricing`)) return jsonResponse({
        reservation: groupFixtureForTest.reservations[0], blocked: null,
        fiscal: { state: "pendiente", coveredCents: 0, pendingCents: 18500000 },
      });
      if (url.endsWith(`/api/groups/${GROUP_ID}/folio`)) return jsonResponse(FOLIO_FIXTURE);
      if (url.endsWith(`/api/groups/${GROUP_ID}/master-folio`)) return jsonResponse(masterFixtureForTest);
      if (url.endsWith(`/api/groups/${GROUP_ID}/invoice-snapshot`)) return jsonResponse(invoiceFixtureForTest);
      if (url.endsWith(`/api/groups/${GROUP_ID}/pending-fiscal-collections`)) return jsonResponse(pendingFiscalCollections);
      if (url.endsWith(`/api/groups/${GROUP_ID}/direct-invoices`)) return jsonResponse([]);
      if (url.endsWith(`/api/groups/${GROUP_ID}`)) return jsonResponse(groupFixtureForTest);
      if (url.endsWith("/api/bed-types")) return jsonResponse([]);
      if (url.endsWith("/api/billing/config")) return jsonResponse({});
      if (url.endsWith("/api/companies")) return jsonResponse([{
        id: "company-mode-test-1",
        razonSocial: "Empresa Modo Anterior SA",
        cuilCuit: "30712345678",
        condicionIva: "Responsable Inscripto",
      }]);
      if (url.endsWith("/api/agencies")) return jsonResponse([]);
      if (url.endsWith("/api/pos-configs")) return jsonResponse([]);
      if (url.endsWith("/api/charge-types")) return jsonResponse([]);
      if (url.endsWith("/api/room-types")) return jsonResponse([]);
      if (url.endsWith("/api/rate-plans")) return jsonResponse([]);
      return new Response("Not found", { status: 404 });
    }));

    apiRequestMock.mockImplementation(async () => jsonResponse({ success: true }));
  });

  it.each(["row", "detail button"])("opens a group reservation from its %s without creating a new tab", async entry => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    try {
      const user = userEvent.setup(); renderPage();
      await user.click(await screen.findByTestId("tab-reservations"));
      await user.click(screen.getByTestId(`${entry === "row" ? "row-reservation" : "button-view-reservation"}-${RESERVATION_ID}`));
      expect(navigateMock).toHaveBeenCalledExactlyOnceWith(`/reservations?view=${RESERVATION_ID}`);
      expect(open).not.toHaveBeenCalled();
      expect(apiRequestMock.mock.calls.filter(([method]) => method !== "GET")).toEqual([]);
    } finally { open.mockRestore(); }
  });

  it("opens the full reservation from the group folio in the current tab", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    try {
      masterFixtureForTest = { ...MASTER_FOLIO_FIXTURE, rooms: [{
        reservationId: RESERVATION_ID, roomNumber: "101", guestName: "Gómez Ana", nights: 5,
        accommodation: 125.5, extras: 0, individualBalance: 0, charges: [], individualPayments: [],
      }] };
      const user = userEvent.setup(); renderPage();
      await user.click(await screen.findByTestId("tab-folio"));
      await user.click(await screen.findByTestId(`button-expand-room-${RESERVATION_ID}`));
      await user.click(screen.getByRole("button", { name: "Ver reserva completa" }));
      expect(navigateMock).toHaveBeenCalledExactlyOnceWith(`/reservations?view=${RESERVATION_ID}`);
      expect(open).not.toHaveBeenCalled();
      expect(apiRequestMock.mock.calls.filter(([method]) => method !== "GET")).toEqual([]);
    } finally { open.mockRestore(); }
  });

  it('retries a preserved group receipt inside the payment dialog, without preparing a new collection',async()=>{
    const body={paymentRequestId:'a7952612-2178-44c9-b2ed-8fa71e2bc65b',paymentRows:[{method:'transfer',amount:'50.00',reference:'original-transfer'}],receiptType:'none',distribution:'manual',distributionDetail:{[RESERVATION_ID]:50}};
    sessionStorage.setItem(`group-receipt-operation:${GROUP_ID}`,JSON.stringify({endpoint:`/api/groups/${GROUP_ID}/payment`,body}));
    const user=userEvent.setup();renderPage();
    await user.click(await screen.findByTestId('button-group-payment'));
    expect(screen.getByText(/original-transfer/)).toBeInTheDocument();
    expect(screen.getByTestId('input-group-payment-amount-0')).toBeDisabled();
    await user.click(screen.getByRole('button',{name:'Reintentar este mismo cobro'}));
    await waitFor(()=>expect(apiRequestMock).toHaveBeenCalledWith('POST',`/api/groups/${GROUP_ID}/payment`,body));
    await waitFor(()=>expect(sessionStorage.getItem(`group-receipt-operation:${GROUP_ID}`)).toBeNull());
  });
  it("requires permission and explicit confirmation for a Master Folio advance exceeding debt", async () => {
    const user = userEvent.setup(); renderPage();
    await user.click(await screen.findByTestId("tab-folio"));
    await user.click(await screen.findByTestId("button-master-payment"));
    await user.type(screen.getByTestId("input-group-entity-search"), "Empresa");
    await user.click(await screen.findByRole("button", { name: /Empresa Modo Anterior SA/i }));
    const amount = screen.getByTestId("input-group-payment-amount-0");
    await user.clear(amount); await user.type(amount, "200");
    expect(await screen.findByTestId("group-credit-advance-confirmation")).toHaveTextContent("Necesitás el permiso");
    expect(screen.getByTestId("button-confirm-group-payment")).toBeDisabled();
    creditAdvancePermitted = true;
    await user.type(amount, "0"); // Triggers render with the newly granted permission.
    await user.clear(amount); await user.type(amount, "200");
    await user.type(screen.getByTestId("input-group-payment-reference-0"), "Transferencia del organizador");
    await user.type(screen.getByLabelText("Motivo del saldo a favor"), "Adelanto del organizador");
    expect(screen.getByTestId("button-confirm-group-payment")).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: /Confirmo registrar este anticipo/ }));
    expect(screen.getByTestId("button-confirm-group-payment")).toBeEnabled();
    await user.clear(amount); await user.type(amount, "201");
    expect(screen.getByRole("checkbox", { name: /Confirmo registrar este anticipo/ })).not.toBeChecked();
    expect(screen.getByTestId("button-confirm-group-payment")).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: /Confirmo registrar este anticipo/ }));
    await user.click(screen.getByTestId("button-confirm-group-payment"));
    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledWith("POST", `/api/groups/${GROUP_ID}/master-payment`, expect.objectContaining({
      leaveUnassigned: true, creditAdvance: { confirmed: true, expectedBalanceCents: 12550, reason: "Adelanto del organizador" },
      concepts: [{ description: `Anticipo a cuenta del grupo ${GROUP_FIXTURE.name}`, amount: 201 }],
    })));
  });

  it("shows existing group credit clearly and permits a further authorized advance at zero fiscal availability", async () => {
    creditAdvancePermitted = true;
    masterFixtureForTest = { ...MASTER_FOLIO_FIXTURE, masterBalance: -10, masterPaid: 135.5 };
    invoiceFixtureForTest = { sources: [], totals: { eligible: 125.5, invoiced: 125.5, available: 0 }, financial: { nonFiscalAdvances: 0, operationalBalance: 0 } };
    const user = userEvent.setup(); renderPage();
    await user.click(await screen.findByTestId("tab-folio"));
    expect(screen.getByTestId("folio-master-balance")).toHaveTextContent("10,00");
    expect(screen.getByTestId("folio-master-balance")).not.toHaveTextContent("-10");
    expect(screen.getByTestId("button-master-payment")).toBeEnabled();
    await user.click(screen.getByTestId("button-master-payment"));
    await user.type(screen.getByTestId("input-group-entity-search"), "Empresa");
    await user.click(await screen.findByRole("button", { name: /Empresa Modo Anterior SA/i }));
    await user.type(screen.getByTestId("input-group-payment-amount-0"), "20");
    const panel = await screen.findByTestId("group-credit-advance-confirmation");
    expect(panel).toHaveTextContent("Saldo a favor actual");
    expect(panel).toHaveTextContent("30,00");
  });

  it("offers individual and bulk restoration from cancelled group slots without restoring on entry", async () => {
    const reservation = { ...GROUP_FIXTURE.reservations[0], id: "cancelled-slot", reservationCode: "ORIGINAL-403", status: "cancelled", guest: { codigo: `GROUP-${GROUP_ID}` } };
    groupFixtureForTest = { ...GROUP_FIXTURE, reservations: [reservation, { ...reservation, id: "cancelled-slot-2", reservationCode: "ORIGINAL-702" }] };
    apiRequestMock.mockResolvedValue(jsonResponse({ fingerprint: "b".repeat(64), canRestore: false, blockers: ["Revisión de disponibilidad"], recoveredActiveSlots: 0, rows: [], blocks: [] }));
    const user = userEvent.setup(); renderPage();
    await user.click(await screen.findByTestId("tab-reservations"));
    await user.click(await screen.findByTestId("button-toggle-cancelled-res"));
    expect(screen.getByTestId("button-restore-group-reservation-cancelled-slot")).toBeInTheDocument();
    await user.click(screen.getByTestId("button-restore-group-reservation-cancelled-slot"));
    expect(await screen.findByRole("heading", { name: "Restaurar reservas del grupo" })).toBeInTheDocument();
    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledWith("POST", `/api/groups/${GROUP_ID}/restore-preview`, { reservationIds: ["cancelled-slot"], roomReassignments: {} }));
    await user.click(screen.getByRole("button", { name: "Volver" }));
    await user.click(screen.getByTestId("button-restore-cancelled-group-reservations"));
    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledWith("POST", `/api/groups/${GROUP_ID}/restore-preview`, { reservationIds: ["cancelled-slot", "cancelled-slot-2"], roomReassignments: {} }));
    expect(apiRequestMock.mock.calls.filter(([, url]) => String(url).endsWith("/restore-reservations"))).toHaveLength(0);
  });

  it("uses the nightly editor from Groups and saves only schedules through the legacy route", async () => {
    groupFixtureForTest = { ...GROUP_FIXTURE, reservations: [{ ...GROUP_FIXTURE.reservations[0],
      pricingScheme: "nightly_v1", finalRatePerNight: "92500.00", totalRoomAmount: "185000.00", pricingRevision: 0,
      checkInDate: "2026-10-28", checkOutDate: "2026-10-30", nights: 2,
      nightlyPricing: [
        { date: "2026-10-28", rateCents: 9000000, discountCents: 0 },
        { date: "2026-10-29", rateCents: 9500000, discountCents: 0 },
      ],
    }] };
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByTestId("tab-reservations"));
    await user.click(await screen.findByTestId(`button-edit-rate-${RESERVATION_ID}`));
    expect(await screen.findByTestId("nightly-pricing-panel")).toBeInTheDocument();
    expect(screen.queryByTestId("input-editing-rate")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Editar tarifas" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Guardar horarios" }));
    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledWith("PATCH", `/api/groups/${GROUP_ID}/reservations/${RESERVATION_ID}/rate`, expect.objectContaining({ finalRatePerNight: "" })));
  });

  it("guarda early check-in con hora y conserva late check-out al editar tarifa", async () => {
    groupFixtureForTest = { ...GROUP_FIXTURE, reservations: [{ ...GROUP_FIXTURE.reservations[0], finalRatePerNight: "100.00", lateCheckOut: true, lateCheckOutTime: "16:00" }] };
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByTestId("tab-reservations"));
    await user.click(await screen.findByTestId(`button-edit-rate-${RESERVATION_ID}`));
    expect(screen.getByTestId("checkbox-early-checkin")).not.toBeChecked();
    expect(screen.getByTestId("checkbox-late-checkout")).toBeChecked();
    await user.click(screen.getByTestId("checkbox-early-checkin"));
    const time = screen.getByTestId("input-early-checkin-time");
    // Native time input is assigned directly because userEvent time typing varies in jsdom.
    const { fireEvent } = await import("@testing-library/react");
    fireEvent.change(time, { target: { value: "08:30" } });
    await user.click(screen.getByTestId("button-save-rate"));
    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledWith("PATCH", `/api/groups/${GROUP_ID}/reservations/${RESERVATION_ID}/rate`, {
      finalRatePerNight: "100.00", earlyCheckIn: true, earlyCheckInTime: "08:30", lateCheckOut: true, lateCheckOutTime: "16:00",
    }));
  });

  it("precarga early check-in y permite quitarlo sin conservar la hora", async () => {
    groupFixtureForTest = { ...GROUP_FIXTURE, reservations: [{ ...GROUP_FIXTURE.reservations[0], finalRatePerNight: "100.00", earlyCheckIn: true, earlyCheckInTime: "09:00" }] };
    const user = userEvent.setup(); renderPage();
    await user.click(await screen.findByTestId("tab-reservations"));
    await user.click(await screen.findByTestId(`button-edit-rate-${RESERVATION_ID}`));
    expect(screen.getByTestId("checkbox-early-checkin")).toBeChecked();
    expect(screen.getByTestId("input-early-checkin-time")).toHaveValue("09:00");
    await user.click(screen.getByTestId("checkbox-early-checkin"));
    await user.click(screen.getByTestId("button-save-rate"));
    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledWith("PATCH", `/api/groups/${GROUP_ID}/reservations/${RESERVATION_ID}/rate`, expect.objectContaining({ earlyCheckIn: false, earlyCheckInTime: null })));
  });

  it("calculates Caja only from tender rows, excluding cuenta corriente", () => {
    expect(calculateGroupCajaToday([
      { method: "cash", amount: "100" },
      { method: "transfer", amount: "200" },
      { method: "cuenta_corriente", amount: "75" },
    ])).toBe(300);
    // Retentions are separate settlement fields and never belong in this
    // tender-only calculation.
    expect(calculateGroupCajaToday([
      { method: "cash", amount: "300" },
      { method: "cuenta_corriente", amount: "60" },
      { method: "retencion", amount: "40" },
      { method: "other", amount: "25" },
    ])).toBe(300);
  });

  it("keeps room application previews cent-exact and balance-capped", () => {
    expect(allocateBalanceCappedGroupRooms(60.01, [
      { id: "room-a", balance: 10.01 },
      { id: "room-b", balance: 100 },
      { id: "room-c", balance: 100 },
    ], "equal").allocations).toEqual({ "room-a": 10.01, "room-b": 25, "room-c": 25 });
    expect(allocateBalanceCappedGroupRooms(0.04, [
      { id: "room-a", balance: 0.01 },
      { id: "room-b", balance: 0.02 },
      { id: "room-c", balance: 100 },
    ], "proportional").allocations).toEqual({ "room-a": 0, "room-b": 0, "room-c": 0.04 });
    expect(allocateBalanceCappedGroupRooms(0.05, [
      { id: "room-a", balance: 1 },
      { id: "room-b", balance: 1 },
      { id: "room-c", balance: 1 },
    ], "proportional").allocations).toEqual({ "room-a": 0.02, "room-b": 0.02, "room-c": 0.01 });
    expect(resolveAutomaticGroupRoomAllocationMode("equal", true)).toBe("proportional");
  });

  it("opens from Pago Grupal in Detallados and clears the previous operation on reopen", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId("text-group-name");

    await user.click(screen.getByTestId("button-group-payment"));
    expect(screen.getByTestId("button-group-advance-breakdown-detallados")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("button-group-advance-breakdown-none")).toHaveAttribute("aria-pressed", "false");

    await user.type(screen.getByTestId("input-group-entity-search"), "Empresa");
    await user.click(await screen.findByRole("button", { name: /Empresa Modo Anterior SA/i }));
    const amount = screen.getByTestId("input-group-payment-amount-0");
    await user.type(amount, "42");
    await user.click(screen.getByRole("button", { name: "Cancelar" }));

    await user.click(screen.getByTestId("tab-folio"));
    await user.click(screen.getByTestId("button-master-payment"));
    expect(screen.getByTestId("button-group-advance-breakdown-none")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("button-group-advance-breakdown-detallados")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("input-group-payment-amount-0")).toHaveValue(125.5);
    expect(screen.getByTestId("input-group-entity-search")).toHaveValue("");
  });

  it("recovers an older emitted fiscal invoice using its advance split rather than its stale gross payment row", async () => {
    pendingFiscalCollections = [{
      id: 901,
      items: [{ descripcion: "Servicios grupales", cantidad: 1, precioUnitario: 360, subtotal: 360 }],
      intent: {
        endpoint: `/api/groups/${GROUP_ID}/payment`,
        body: {
          receiptType: "factura_b",
          paymentRows: [{ method: "cash", amount: "360.00", reference: "FINAL-360" }],
          concepts: [{ description: "Servicios grupales", amount: 360 }],
          settlementBreakdown: { documentTotal: 360, appliedAdvances: 60, newCollection: 360 },
        },
      },
    }];

    renderPage();

    await waitFor(() => expect(apiRequestMock).toHaveBeenCalledWith(
      "POST",
      `/api/groups/${GROUP_ID}/payment`,
      expect.objectContaining({
        paymentRows: [expect.objectContaining({ amount: "300.00" })],
        concepts: [{ description: "Servicios grupales", amount: 360 }],
        settlementBreakdown: {
          documentTotal: 360,
          appliedAdvances: 60,
          newCollection: 300,
        },
        invoiceData: {
          id: 901,
          groupPaymentIntent: pendingFiscalCollections[0].intent,
        },
      }),
    ));
  });

  it("opens from Pagar Folio Maestro in Sin desglose and resets before opening Pago Grupal", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId("text-group-name");

    await user.click(screen.getByTestId("tab-folio"));
    await user.click(screen.getByTestId("button-master-payment"));
    expect(screen.getByTestId("button-group-advance-breakdown-none")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("button-group-advance-breakdown-detallados")).toHaveAttribute("aria-pressed", "false");

    await user.type(screen.getByTestId("input-group-entity-search"), "Empresa");
    await user.click(await screen.findByRole("button", { name: /Empresa Modo Anterior SA/i }));
    const amount = screen.getByTestId("input-group-payment-amount-0");
    expect(amount).toHaveValue(125.5);
    await user.clear(amount);
    await user.type(amount, "9");
    await user.click(screen.getByRole("button", { name: "Cancelar" }));

    await user.click(screen.getByTestId("button-group-payment"));
    expect(screen.getByTestId("button-group-advance-breakdown-detallados")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("button-group-advance-breakdown-none")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("input-group-payment-amount-0")).toHaveDisplayValue("");
    expect(screen.getByTestId("input-group-entity-search")).toHaveValue("");
  });

  it("keeps a master-folio settlement entry point visible after all rooms checked out", async () => {
    const user = userEvent.setup();
    groupFixtureForTest = {
      ...GROUP_FIXTURE,
      status: "finished",
      reservations: GROUP_FIXTURE.reservations.map((reservation) => ({ ...reservation, status: "checked_out" })),
    };
    renderPage();
    await screen.findByTestId("text-group-name");

    const settleButton = await screen.findByTestId("button-settle-master-after-checkout");
    await user.click(settleButton);
    expect(screen.getByTestId("button-group-advance-breakdown-none")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("input-group-payment-amount-0")).toHaveValue(125.5);
  });

  it("updates receipt concepts when manually switching destinations repeatedly", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId("text-group-name");

    await user.click(screen.getByTestId("button-group-payment"));
    await user.type(screen.getByTestId("input-group-entity-search"), "Empresa");
    await user.click(await screen.findByRole("button", { name: /Empresa Modo Anterior SA/i }));

    const amount = screen.getByTestId("input-group-payment-amount-0");
    await user.type(amount, "42");
    await user.type(screen.getByTestId("input-group-payment-reference-0"), "REC-MODES-001");

    const preview = () => screen.getByTestId("group-advance-breakdown-preview");
    const detailedConcept = "Hab. 101 — Alojamiento";
    const globalConcept = "Pago grupal — Grupo Modos de Pago";

    expect(screen.getByTestId("button-group-advance-breakdown-detallados")).toHaveAttribute("aria-pressed", "true");
    expect(preview()).toHaveTextContent(detailedConcept);
    expect(preview()).toHaveTextContent("42,00");

    await user.click(screen.getByTestId("button-group-destino-master"));
    expect(screen.getByTestId("button-group-advance-breakdown-none")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("button-group-advance-breakdown-detallados")).toHaveAttribute("aria-pressed", "false");
    expect(preview()).toHaveTextContent(globalConcept);
    expect(preview()).not.toHaveTextContent(detailedConcept);
    expect(amount).toHaveValue(42);

    await user.click(screen.getByTestId("button-group-destino-distribute"));
    expect(screen.getByTestId("button-group-advance-breakdown-detallados")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("button-group-advance-breakdown-none")).toHaveAttribute("aria-pressed", "false");
    expect(preview()).toHaveTextContent(detailedConcept);
    expect(preview()).not.toHaveTextContent(globalConcept);
    expect(amount).toHaveValue(42);

    await user.click(screen.getByTestId("button-group-destino-master"));
    expect(screen.getByTestId("button-group-advance-breakdown-none")).toHaveAttribute("aria-pressed", "true");
    expect(preview()).toHaveTextContent(globalConcept);
    expect(preview()).not.toHaveTextContent(detailedConcept);
    expect(preview()).toHaveTextContent("42,00");
  });

  it("keeps the gross fiscal total separate from a prior advance and returns Edit to the payment draft", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId("text-group-name");

    await user.click(screen.getByTestId("button-group-payment"));
    await user.type(screen.getByTestId("input-group-entity-search"), "Empresa");
    await user.click(await screen.findByRole("button", { name: /Empresa Modo Anterior SA/i }));
    await user.click(screen.getByTestId("button-group-con-comprobante"));

    const paymentSummary = screen.getByTestId("group-fiscal-amount-summary");
    expect(screen.getByTestId("group-room-application-preview")).toHaveTextContent("Aplicación prevista por habitación");
    expect(paymentSummary).toHaveTextContent("Total documento fiscal (bruto)");
    expect(paymentSummary).toHaveTextContent("360,00");
    expect(paymentSummary).toHaveTextContent("Anticipos no fiscales previos aplicados");
    expect(paymentSummary).toHaveTextContent("60,00");
    expect(paymentSummary).toHaveTextContent("Cobro de hoy");
    expect(paymentSummary).toHaveTextContent("300,00");

    await user.click(screen.getByTestId("button-confirm-group-payment"));
    const confirmation = await screen.findByTestId("group-invoice-settlement-summary");
    expect(confirmation).toHaveTextContent("Total documento fiscal (bruto)");
    expect(confirmation).toHaveTextContent("Anticipos no fiscales previos aplicados (ya cobrados)");
    expect(confirmation).toHaveTextContent("Cobro de hoy");
    expect(confirmation).toHaveTextContent("Total cubierto");
    expect(confirmation).toHaveTextContent("360,00");
    expect(confirmation).toHaveTextContent("300,00");

    await user.click(screen.getByTestId("button-invoice-edit"));
    expect(await screen.findByRole("heading", { name: "Pago Grupal" })).toBeInTheDocument();
    expect(screen.getByTestId("input-group-payment-amount-0")).toHaveValue(300);
  });
  it('selects one room for collection, prefills only its balance and keeps checkout disabled',async()=>{
    const user=userEvent.setup();renderPage();await screen.findByTestId('text-group-name');
    await user.click(screen.getByTestId('button-group-payment'));
    await user.click(screen.getByTestId('select-group-payment-target-room'));
    await user.click(screen.getByRole('option',{name:/Sólo hab. 101/}));
    expect(screen.getByTestId('input-group-payment-amount-0')).toHaveValue(125.5);
    expect(document.getElementById('close-all-rooms')).toBeDisabled();
    expect(screen.getByTestId('select-group-payment-distribution')).toBeDisabled();
    expect(screen.getByText(/Se aplica únicamente a la habitación elegida/)).toBeInTheDocument();
    expect(apiRequestMock).not.toHaveBeenCalledWith('POST',expect.anything(),expect.anything());
  });

});
