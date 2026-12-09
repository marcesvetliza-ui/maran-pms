import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SpaReceiptDelivery, appliedSpaInvoice } from "./spa-receipt-delivery";
import type { FundingOperation } from "./paymentFunding";

let target: Window;
let invoice: Record<string, unknown>;
let calls: string[];
let pdfFails: boolean;
const json = (value: unknown) =>
  new Response(JSON.stringify(value), {
    headers: { "content-type": "application/json" },
  });
beforeEach(() => {
  calls = [];
  pdfFails = false;
  invoice = {
    id: 42,
    spa_account_id: "spa-1",
    estado: "emitida",
    tipo_comprobante: "FB",
    punto_venta: 23,
    numero: 10,
    monto_total: "1234.50",
  };
  const doc = document.implementation.createHTMLDocument();
  target = {
    document: doc,
    closed: false,
    close: vi.fn(),
    focus: vi.fn(),
    print: vi.fn(),
  } as unknown as Window;
  vi.spyOn(window, "open").mockReturnValue(target);
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = vi.fn(() => "blob:pdf");
      static revokeObjectURL = vi.fn();
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      expect(init?.method ?? "GET").toBe("GET");
      calls.push(path);
      if (path.endsWith("/pdf"))
        return pdfFails
          ? new Response("failed", { status: 500 })
          : new Response("%PDF-test", {
              headers: { "content-type": "application/pdf" },
            });
      if (path === "/api/billing/invoices/42") return json(invoice);
      if (path === "/api/spa/accounts/spa-1")
        return json({ appointmentId: "apt-1" });
      if (path === "/api/spa/appointments/apt-1")
        return json({
          id: "apt-1",
          guestName: '<img src=x onerror="alert(1)">',
          guestLastName: "Prueba",
          appointmentDate: "2026-12-09",
          startTime: "14:00",
          endTime: "15:30",
          treatmentId: "t1",
          cabinId: "c1",
          professionalId: "p1",
          notes: "Observación <script>alert(1)</script>",
        });
      if (path === "/api/spa/treatments")
        return json([
          {
            id: "t1",
            name: "Tratamiento de prueba",
            price: "9999",
            durationMinutes: 90,
          },
        ]);
      if (path === "/api/spa/cabins") return json([{ id: "c1", name: "Agua" }]);
      if (path === "/api/spa/professionals")
        return json([{ id: "p1", name: "Profesional de prueba" }]);
      throw new Error(path);
    }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("entrega SPA del comprobante existente", () => {
  it("reserva la ventana durante el clic y entrega el PDF y las dos copias del formato existente", async () => {
    const delivery = new SpaReceiptDelivery("spa-1");
    delivery.begin();
    expect(window.open).toHaveBeenCalledOnce();
    expect(calls).toHaveLength(0);
    const result = await delivery.deliver("42");
    expect(result).toEqual({ invoiceId: "42", fiscal: true, errors: [] });
    expect(target.print).toHaveBeenCalledOnce();
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledOnce();
    const text = target.document.body.textContent;
    expect(text).toContain("COPIA CLIENTE");
    expect(text).toContain("COPIA ESTABLECIMIENTO — FIRMAR");
    expect(text).toContain("DOCUMENTO NO FISCAL");
    expect(text).toContain("FB 0023-00000010");
    expect(text).toContain("1.234,50");
    expect(text).not.toContain("9.999,00");
    expect(text).toContain("Tratamiento de prueba");
    expect(text).toContain("Agua");
    expect(target.document.head.textContent).toMatch(/size: 80mm \d+mm/);
    expect(target.document.head.textContent).not.toContain("page-break-after: always");
    expect(target.document.querySelectorAll("img, script")).toHaveLength(0);
  });
  it("no repite la entrega automática y permite reimprimir sin descargar ni emitir de nuevo", async () => {
    const delivery = new SpaReceiptDelivery("spa-1");
    delivery.begin();
    await delivery.deliver("42");
    await delivery.deliver("42");
    expect(target.print).toHaveBeenCalledOnce();
    expect(calls.filter((p) => p.endsWith("/pdf"))).toHaveLength(1);
    delivery.begin();
    await delivery.deliver("42", { pdf: false, print: true }, true);
    expect(target.print).toHaveBeenCalledTimes(2);
    expect(calls.filter((p) => p.endsWith("/pdf"))).toHaveLength(1);
  });
  it("descarga el PDF aunque la ventana esté bloqueada y conserva el ID para recuperar la entrega", async () => {
    vi.mocked(window.open).mockReturnValue(null);
    const delivery = new SpaReceiptDelivery("spa-1");
    delivery.begin();
    expect(await delivery.deliver("42")).toMatchObject({
      invoiceId: "42",
      errors: ["No se pudo abrir la impresión de la comanda."],
    });
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledOnce();
  });
  it("repetir sólo la descarga conserva un error de impresión hasta reimprimir", async () => {
    vi.mocked(window.open).mockReturnValue(null);
    const delivery = new SpaReceiptDelivery("spa-1");
    delivery.begin();
    await delivery.deliver("42");
    expect(
      await delivery.deliver("42", { pdf: true, print: false }, true),
    ).toMatchObject({
      retry: { pdf: false, print: true },
      errors: ["No se pudo abrir la impresión de la comanda."],
    });
    vi.mocked(window.open).mockReturnValue(target);
    delivery.begin();
    expect(
      await delivery.deliver("42", { pdf: false, print: true }, true),
    ).toMatchObject({ errors: [] });
    expect(target.print).toHaveBeenCalledOnce();
  });
  it("un fallo de PDF no impide imprimir y reintentar sólo el PDF no vuelve a imprimir", async () => {
    pdfFails = true;
    const delivery = new SpaReceiptDelivery("spa-1");
    delivery.begin();
    expect(await delivery.deliver("42")).toMatchObject({
      errors: ["No se pudo descargar el PDF."],
    });
    expect(target.print).toHaveBeenCalledOnce();
    pdfFails = false;
    expect(
      await delivery.deliver("42", { pdf: true, print: false }, true),
    ).toMatchObject({ errors: [] });
    expect(target.print).toHaveBeenCalledOnce();
  });
  it.each([
    { estado: "autorizacion_pendiente" },
    { spa_account_id: "otro-folio" },
  ])("no entrega un documento sin confirmar o ajeno: %j", async (patch) => {
    Object.assign(invoice, patch);
    const delivery = new SpaReceiptDelivery("spa-1");
    delivery.begin();
    expect((await delivery.deliver("42"))?.errors).not.toHaveLength(0);
    expect(target.print).not.toHaveBeenCalled();
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
    expect(target.close).toHaveBeenCalled();
  });
  it("el voucher conserva la identificación no fiscal", async () => {
    invoice.tipo_comprobante = "cierre_spa";
    const delivery = new SpaReceiptDelivery("spa-1");
    delivery.begin();
    expect(await delivery.deliver("42")).toMatchObject({
      fiscal: false,
      errors: [],
    });
    expect(target.document.body.textContent).toContain(
      "Descargar PDF del voucher",
    );
    expect(target.document.body.textContent).not.toContain("PDF fiscal");
  });
  it("sólo entrega operaciones aplicadas del folio y conserva la referencia fiscal canónica", () => {
    const operation = {
      status: "applied",
      scope: { kind: "spa", id: "spa-1" },
      invoice: { invoiceId: "42" },
    } as FundingOperation;
    expect(appliedSpaInvoice(operation, "spa-1")).toBe("42");
    for (const status of [
      "reserved",
      "authorizing",
      "fiscal_unknown",
      "authorized_pending_link",
      "aborted",
    ] as const)
      expect(
        appliedSpaInvoice({ ...operation, status }, "spa-1"),
      ).toBeUndefined();
    expect(appliedSpaInvoice(operation, "otro-folio")).toBeUndefined();
    expect(
      appliedSpaInvoice({ ...operation, invoice: null }, "spa-1"),
    ).toBeUndefined();
  });
});
