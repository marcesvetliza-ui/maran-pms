import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RegisteredAdvanceInvoiceReview } from "@shared/registeredAdvanceInvoice";
const api = vi.hoisted(() => vi.fn());
vi.mock("@/lib/queryClient", async (original) => ({
  ...(await original<typeof import("@/lib/queryClient")>()),
  apiRequest: api,
}));
import { useRegisteredAdvanceInvoiceRecovery } from "./use-registered-advance-invoice-recovery";

const rejection = {
  code: "10015",
  environment: "homologacion",
  original: "10015: CUIT no registrado",
  explanation: "Conservá el CUIT real.",
};
const status = (
  state: RegisteredAdvanceInvoiceReview["state"],
  extra = {},
): RegisteredAdvanceInvoiceReview => ({
  reservationId: "stay",
  paymentId: "advance",
  operationId: "original-operation",
  state,
  canVerifyRejection: state === "rejected",
  rejection,
  ...extra,
});
const response = (value: any) =>
  new Response(JSON.stringify(value), { status: 200 });

describe("Registered advance automatic fiscal verification", () => {
  beforeEach(() => api.mockReset());
  it("verifies and retires a rejected draft once, retaining its reason; never emits or collects", async () => {
    api
      .mockResolvedValueOnce(response(status("rejected")))
      .mockResolvedValueOnce(response({ corrected: true }))
      .mockResolvedValueOnce(response(status("ready")));
    const { result, rerender } = renderHook(() =>
      useRegisteredAdvanceInvoiceRecovery(true, "stay", "advance"),
    );
    expect(result.current.blocksEmission).toBe(true);
    await waitFor(() => expect(result.current.blocksEmission).toBe(false));
    expect(result.current.review?.rejection).toEqual(rejection);
    rerender();
    expect(api.mock.calls).toEqual([
      ["GET", "/api/reservations/stay/payments/advance/invoice-review"],
      [
        "POST",
        "/api/billing/reservations/stay/operations/original-operation/correct-reception",
        {},
      ],
      ["GET", "/api/reservations/stay/payments/advance/invoice-review"],
    ]);
  });
  it("links an already authorized document without issuing another invoice", async () => {
    const invoice = {
      id: 12,
      tipo_comprobante: "FB",
      punto_venta: 5,
      numero: 574,
      cae: "12345678901234",
    };
    api
      .mockResolvedValueOnce(response(status("rejected")))
      .mockResolvedValueOnce(response({ recovered: true }))
      .mockResolvedValueOnce(response(status("issued", { invoice })))
      .mockResolvedValueOnce(response({ linked: true }));
    const { result } = renderHook(() =>
      useRegisteredAdvanceInvoiceRecovery(true, "stay", "advance"),
    );
    await waitFor(() => expect(result.current.linkedInvoice).toEqual(invoice));
    expect(api).toHaveBeenLastCalledWith(
      "PATCH",
      "/api/payments/advance/invoice",
      { invoiceData: invoice },
    );
    expect(
      api.mock.calls.some(
        ([, path]) =>
          path === "/api/billing/invoices" || path === "/api/payments",
      ),
    ).toBe(false);
  });
  it("preserves uncertain fiscal results without automatic authorization or retirement", async () => {
    api.mockResolvedValueOnce(response(status("pending")));
    const { result } = renderHook(() =>
      useRegisteredAdvanceInvoiceRecovery(true, "stay", "advance"),
    );
    await waitFor(() => expect(result.current.busy).toBe(false));
    expect(result.current.blocksEmission).toBe(true);
    expect(api).toHaveBeenCalledTimes(1);
  });
  it("does not discard a draft when ARCA verification is unavailable and can retry a read", async () => {
    api
      .mockResolvedValueOnce(response(status("rejected")))
      .mockRejectedValueOnce(new Error("ARCA no responde"))
      .mockResolvedValueOnce(response(status("rejected")));
    const { result } = renderHook(() =>
      useRegisteredAdvanceInvoiceRecovery(true, "stay", "advance"),
    );
    await waitFor(() =>
      expect(result.current.error).toContain("ARCA no responde"),
    );
    expect(result.current.blocksEmission).toBe(true);
    expect(result.current.review?.rejection).toEqual(rejection);
    api.mockResolvedValueOnce(response(status("ready")));
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.blocksEmission).toBe(false));
  });
  it("accepts verification completed concurrently by another browser", async () => {
    api
      .mockResolvedValueOnce(response(status("rejected")))
      .mockRejectedValueOnce(new Error("Otra sesión completó el intento"))
      .mockResolvedValueOnce(response(status("ready")))
      .mockResolvedValueOnce(response(status("ready")));
    const { result } = renderHook(() =>
      useRegisteredAdvanceInvoiceRecovery(true, "stay", "advance"),
    );
    await waitFor(() => expect(result.current.blocksEmission).toBe(false));
    expect(result.current.error).toBeUndefined();
  });
  it("a late response for the previous room cannot trigger correction or linking", async () => {
    let resolveOld!: (value: Response) => void;
    api.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        }),
    );
    const { result, rerender } = renderHook(
      ({ payment }) =>
        useRegisteredAdvanceInvoiceRecovery(true, "stay", payment),
      { initialProps: { payment: "advance" } },
    );
    api.mockResolvedValueOnce(response(status("ready", { paymentId: "next" })));
    rerender({ payment: "next" });
    await waitFor(() => expect(result.current.blocksEmission).toBe(false));
    await act(async () => {
      resolveOld(response(status("rejected")));
    });
    expect(api.mock.calls.every(([method]) => method === "GET")).toBe(true);
    expect(result.current.review?.paymentId).toBe("next");
  });
  it("does not apply a status received for a different payment", async () => {
    api.mockResolvedValueOnce(
      response(status("rejected", { paymentId: "other" })),
    );
    const { result } = renderHook(() =>
      useRegisteredAdvanceInvoiceRecovery(true, "stay", "advance"),
    );
    await waitFor(() =>
      expect(result.current.error).toContain("no corresponde"),
    );
    expect(api).toHaveBeenCalledTimes(1);
  });
  it("leaves ordinary invoices, closed dialogs and group payment dialogs unchanged", () => {
    renderHook(() =>
      useRegisteredAdvanceInvoiceRecovery(false, "stay", "advance"),
    );
    renderHook(() =>
      useRegisteredAdvanceInvoiceRecovery(true, "stay", undefined),
    );
    renderHook(() =>
      useRegisteredAdvanceInvoiceRecovery(true, undefined, "advance"),
    );
    expect(api).not.toHaveBeenCalled();
  });
});
